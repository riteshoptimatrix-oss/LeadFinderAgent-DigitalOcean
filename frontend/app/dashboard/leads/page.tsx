'use client';

import { useState, useEffect, Suspense, useCallback, useRef, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { PageHeader } from '@/src/components/common/PageHeader';

const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:8000/api/v1').replace('localhost', '127.0.0.1');
import {
  Download,
  Trash2,
  Search,
  Filter,
  ChevronDown,
  Mail,
  Phone,
  Globe,
  ChevronRight,
  ChevronLeft,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Copy,
  History,
  Loader2,
  CheckCheck,
  X,
  SlidersHorizontal,
  MoreHorizontal,
  Plus,
  Building2,
  MapPin,
  ExternalLink,
  RefreshCw,
  FileSpreadsheet,
  Send,
  Share2,
  UserCheck,
  Eye,
  EyeOff,
  UserPlus,
  Users,
  Check,
  RotateCcw,
  Tag,
  Minimize2,
  Maximize2
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { toast } from 'sonner';
import { useAuthStore } from '@/src/features/auth/store';
import type { SearchSession } from '@/src/components/search-sessions/SearchSessionsModal';
import SearchSessionBanner from '@/src/components/search-sessions/SearchSessionBanner';
import { formatLocation } from '@/src/lib/utils';
import { getLeadAnalysisDisplayState, getLeadAnalysisState } from '@/src/lib/leadAnalysisStatus';
import LeadsFilterBar, {
  computeDateIsoRange,
  DatePreset,
  DuplicateFilter,
  HasFilterValue,
  LeadFilterOptions,
  LeadSourceFilter,
  LifecycleStatusFilter,
} from '@/src/components/leads/LeadsFilterBar';
import {
  EMPTY_LOCATION,
  LocationSelection,
} from '@/src/components/leads/HierarchicalLocationDropdown';

// Dynamically import heavy drawer and modals to keep the initial page chunk light and fast
const LeadAnalysisDrawer = dynamic(() => import('@/src/components/leads/LeadAnalysisDrawer'), { ssr: false });
const LeadDetailDrawer = dynamic(() => import('@/src/components/leads/LeadDetailDrawer'), { ssr: false });
const BulkAIAnalysisMonitor = dynamic(() => import('@/src/components/ai-analysis/BulkAIAnalysisMonitor'), { ssr: false });
const BulkAnalysisModal = dynamic(() => import('@/src/components/ai-analysis/BulkAnalysisModal'), { ssr: false });
const SearchSessionsModal = dynamic(() => import('@/src/components/search-sessions/SearchSessionsModal'), { ssr: false });

function getLeadCategoryDisplay(lead: any): string | null {
  const candidates = [
    lead?.category,
    lead?.search_keyword,
    lead?.keyword,
    lead?.lead_intelligence?.lead_category,
    lead?.business_intelligence?.industry,
    lead?.ai_analysis?.industry,
  ];
  for (const val of candidates) {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed && trimmed.toUpperCase() !== 'UNCATEGORIZED') {
        return trimmed;
      }
    }
  }
  return null;
}

function loadTrackedAnalysisStarts(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const stored = sessionStorage.getItem('optimatrix_analyzing_leads');
    if (!stored) return {};
    const parsed: Record<string, number> = JSON.parse(stored);
    const now = Date.now();
    return Object.fromEntries(
      Object.entries(parsed).filter(([, ts]) => now - Number(ts) < 300000)
    );
  } catch {
    return {};
  }
}

function getPaginationPages(currentPage: number, totalPages: number): (number | 'ellipsis-start' | 'ellipsis-end')[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i);
  }

  // When near the start (pages 1 to 4)
  if (currentPage < 4) {
    return [0, 1, 2, 3, 4, 'ellipsis-end', totalPages - 1];
  }

  // When near the end
  if (currentPage >= totalPages - 4) {
    return [
      0,
      'ellipsis-start',
      totalPages - 5,
      totalPages - 4,
      totalPages - 3,
      totalPages - 2,
      totalPages - 1,
    ];
  }

  // In the middle
  return [
    0,
    'ellipsis-start',
    currentPage - 1,
    currentPage,
    currentPage + 1,
    'ellipsis-end',
    totalPages - 1,
  ];
}

function LeadsPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const urlJobId = searchParams.get('job_id');
  const urlCampaignId = searchParams.get('campaign_id') || '';
  const urlPage = searchParams.get('page');
  const urlLimit = searchParams.get('limit');
  const urlSearch = searchParams.get('keyword') || searchParams.get('search');
  const urlState = searchParams.get('state') || '';
  const urlDistrict = searchParams.get('district') || '';
  const urlCity = searchParams.get('city') || '';
  const urlArea = searchParams.get('area') || '';
  const urlCategory = searchParams.get('category');
  const urlDatePreset = (searchParams.get('date_preset') as DatePreset) || 'all';
  const urlDateFrom = searchParams.get('date_from') || '';
  const urlDateTo = searchParams.get('date_to') || '';
  const urlSortBy = searchParams.get('sort_by') || 'created_at';
  const urlSortOrder = searchParams.get('sort_order') ? parseInt(searchParams.get('sort_order')!, 10) : -1;
  const urlAssignedTo = searchParams.get('assigned_to') || '';
  const urlIsAutoLead = searchParams.get('is_auto_lead') || 'all';
  const urlHasWebsite = searchParams.get('has_website');
  const urlHasPhone = searchParams.get('has_phone');

  const [page, setPage] = useState(() => (urlPage ? Math.max(0, parseInt(urlPage, 10)) : 0));
  const [limit, setLimit] = useState(() => (urlLimit ? parseInt(urlLimit, 10) : 10));
  const [searchQuery, setSearchQuery] = useState(() => urlSearch || '');
  const [debouncedSearch, setDebouncedSearch] = useState(() => urlSearch || '');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('list');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [datePreset, setDatePreset] = useState<DatePreset>(() => urlDatePreset);
  const [dateFrom, setDateFrom] = useState(() => urlDateFrom);
  const [dateTo, setDateTo] = useState(() => urlDateTo);
  const [lifecycleStatus, setLifecycleStatus] = useState<LifecycleStatusFilter>('all');
  const [duplicateFilter, setDuplicateFilter] = useState<DuplicateFilter>('all');
  const [easStatusFilter, setEasStatusFilter] = useState<'all' | 'sent' | 'failed' | 'pending'>('all');
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<'excel' | 'csv'>('excel');
  const [exportColumns, setExportColumns] = useState<string[]>([
    'name', 'category', 'search_keyword', 'lifecycle_status', 'source', 'collected_at', 'last_verified_at',
    'phone', 'all_phones', 'whatsapp_number', 'email', 'all_emails', 'website', 'social_links',
    'google_rating', 'review_count', 'completeness_score', 'ai_score', 'ai_status', 'ai_summary',
    'next_action', 'is_duplicate', 'assigned_user_email', 'country', 'state', 'district', 'city', 'area', 'address', 'google_maps_url',
  ]);
  const [filterLocation, setFilterLocation] = useState<LocationSelection>(() => ({
    state: urlState,
    district: urlDistrict,
    city: urlCity,
    area: urlArea,
  }));
  const [filterCategory, setFilterCategory] = useState(() => urlCategory || '');
  const [hasWebsite, setHasWebsite] = useState<HasFilterValue>(() =>
    urlHasWebsite === 'true' ? 'yes' : urlHasWebsite === 'false' ? 'no' : 'all'
  );
  const [hasPhone, setHasPhone] = useState<HasFilterValue>(() =>
    urlHasPhone === 'true' ? 'yes' : urlHasPhone === 'false' ? 'no' : 'all'
  );
  const [filterAssignedTo, setFilterAssignedTo] = useState(() => urlAssignedTo);
  const [filterIsAutoLead, setFilterIsAutoLead] = useState<LeadSourceFilter>(() =>
    urlIsAutoLead === 'true' || urlIsAutoLead === 'auto'
      ? 'auto'
      : urlIsAutoLead === 'false' || urlIsAutoLead === 'manual'
        ? 'manual'
        : 'all'
  );
  const [sortBy, setSortBy] = useState(() => urlSortBy);
  const [sortOrder, setSortOrder] = useState(() => urlSortOrder);

  // Debounce search query for smooth typing without redundant API calls
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Keep search & filter states synchronized when URL search params change
  useEffect(() => {
    const currentUrlSearch = searchParams.get('keyword') || searchParams.get('search') || '';
    if (currentUrlSearch !== searchQuery) {
      setSearchQuery(currentUrlSearch);
      setPage(0);
    }
    const currentUrlAssignedTo = searchParams.get('assigned_to') || '';
    if (currentUrlAssignedTo !== filterAssignedTo) {
      setFilterAssignedTo(currentUrlAssignedTo);
      setPage(0);
    }
  }, [searchParams]);

  // Currently starting analysis indicator per lead
  const [startingAnalysisId, setStartingAnalysisId] = useState<string | null>(null);
  const [analysisStartedAt, setAnalysisStartedAt] = useState<Record<string, number>>(loadTrackedAnalysisStarts);

  // Load analyzing IDs from sessionStorage to survive page refresh
  const [analyzingLeadIds, setAnalyzingLeadIds] = useState<Set<string>>(
    () => new Set(Object.keys(loadTrackedAnalysisStarts()))
  );

  // Sync analyzingLeadIds to sessionStorage whenever it changes
  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        const entries: Record<string, number> = {};
        analyzingLeadIds.forEach(id => {
          entries[id] = analysisStartedAt[id] || Date.now();
        });
        sessionStorage.setItem('optimatrix_analyzing_leads', JSON.stringify(entries));
      } catch { }
    }
  }, [analyzingLeadIds, analysisStartedAt]);

  // Lead Analysis Drawer state
  const [selectedDrawerLead, setSelectedDrawerLead] = useState<any | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerAutoStart, setDrawerAutoStart] = useState(false);

  // Lead Detail Drawer state (all secondary info)
  const [detailDrawerLead, setDetailDrawerLead] = useState<any | null>(null);
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);

  // Add Lead Modal state
  const [isAddLeadOpen, setIsAddLeadOpen] = useState(false);
  const [newLeadForm, setNewLeadForm] = useState({
    name: '',
    phone: '',
    email: '',
    website: '',
    category: '',
    city: '',
    state: '',
    address: ''
  });

  const handleOpenAnalysisDrawer = (targetLead: any, autoStart: boolean = false, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedDrawerLead(targetLead);
    setDrawerAutoStart(autoStart);
    setDrawerOpen(true);
  };

  const handleSingleAnalysisComplete = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['leads'], refetchType: 'active' }),
      queryClient.invalidateQueries({ queryKey: ['lead'], refetchType: 'active' }),
      queryClient.invalidateQueries({ queryKey: ['leadAnalysisSummary'], refetchType: 'active' }),
    ]);
    await queryClient.refetchQueries({ queryKey: ['leads'], type: 'active' });
  };

  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkModalNonce, setBulkModalNonce] = useState(0);
  const [bulkQueueId, setBulkQueueId] = useState<string | null>(null);
  const [bulkQueueName, setBulkQueueName] = useState('Bulk AI Website Analysis');
  const [bulkMinimized, setBulkMinimized] = useState(false);

  const [sessionsModalOpen, setSessionsModalOpen] = useState(false);
  const [activeSession, setActiveSession] = useState<SearchSession | null>(null);

  // Send to EasyAdServer state (Dynamic for all authorized users)
  const authUser = useAuthStore((state) => state.user);
  const [showEasyAdServerModal, setShowEasyAdServerModal] = useState(false);
  const [isEasyAdServerMinimized, setIsEasyAdServerMinimized] = useState(false);
  const [isSendingToEasyAdServer, setIsSendingToEasyAdServer] = useState(false);
  const [easyAdServerMode, setEasyAdServerMode] = useState<'selected' | 'all'>('selected');
  const [skipAlreadySent, setSkipAlreadySent] = useState(true);
  const [singleLeadTarget, setSingleLeadTarget] = useState<any | null>(null);
  const [easyAdServerResult, setEasyAdServerResult] = useState<any | null>(null);
  const [activeEasJobId, setActiveEasJobId] = useState<string | null>(null);
  const [easJobProgress, setEasJobProgress] = useState<any | null>(null);
  const [isCancellingEasJob, setIsCancellingEasJob] = useState(false);

  const { data: userProfile } = useQuery({
    queryKey: ['userProfile'],
    queryFn: async () => {
      try {
        const res = await api.get('/users/me');
        return res.data;
      } catch {
        return null;
      }
    },
    staleTime: 60000,
  });

  const isAdmin =
    authUser?.role?.toLowerCase() === 'admin' ||
    userProfile?.role?.toLowerCase() === 'admin' ||
    userProfile?.is_superuser === true;

  // Assignable users for Admin assignment
  const { data: assignableUsersData = [] } = useQuery<{ id: string; email: string; full_name: string; role: string; company_name?: string }[]>({
    queryKey: ['assignable-users-leads-page'],
    queryFn: async () => {
      try {
        const res = await api.get('/leads/assignable-users');
        return Array.isArray(res.data?.data) ? res.data.data : [];
      } catch {
        return [];
      }
    },
    enabled: isAdmin,
  });

  // Leads by User Dropdown State (Admin Only)
  const [isUserDropdownOpen, setIsUserDropdownOpen] = useState(false);
  const [userSearchTerm, setUserSearchTerm] = useState('');
  const userDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (userDropdownRef.current && !userDropdownRef.current.contains(event.target as Node)) {
        setIsUserDropdownOpen(false);
      }
    }
    if (isUserDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isUserDropdownOpen]);

  const allUsersList = useMemo(() => {
    const raw = Array.isArray(assignableUsersData) ? assignableUsersData : [];
    const list = [...raw];
    if (!list.some(u => u && u.email && String(u.email).toLowerCase() === 'kutchtourguide@gmail.com')) {
      list.push({
        id: 'kutch_default',
        email: 'kutchtourguide@gmail.com',
        full_name: 'Kutch Tour Guide',
        role: 'USER',
        company_name: 'Kutch Tour Guide'
      });
    }
    return list;
  }, [assignableUsersData]);

  const filteredUsersList = useMemo(() => {
    if (!Array.isArray(allUsersList)) return [];
    if (!userSearchTerm || !userSearchTerm.trim()) return allUsersList;
    const term = userSearchTerm.trim().toLowerCase();
    return allUsersList.filter(u => {
      if (!u) return false;
      const fn = String(u.full_name || '').toLowerCase();
      const em = String(u.email || '').toLowerCase();
      const cn = String((u as any)?.company_name || '').toLowerCase();
      return fn.includes(term) || em.includes(term) || cn.includes(term);
    });
  }, [allUsersList, userSearchTerm]);

  const selectedUserObj = useMemo(() => {
    if (!filterAssignedTo) return null;
    const target = String(filterAssignedTo).trim().toLowerCase();
    if (!Array.isArray(allUsersList)) return null;
    return allUsersList.find(u => {
      if (!u) return false;
      const uEmail = String(u.email || '').toLowerCase();
      const uId = String(u.id || '');
      return uEmail === target || uId === filterAssignedTo;
    });
  }, [allUsersList, filterAssignedTo]);

  const selectedUserDisplayName = String(
    selectedUserObj?.full_name || selectedUserObj?.email || filterAssignedTo || ''
  );

  const currentAssignedFilterValue = useMemo(() => {
    if (!filterAssignedTo) return '';
    if (filterAssignedTo.toLowerCase() === 'unassigned') return 'unassigned';
    if (selectedUserObj) {
      return selectedUserObj.email || selectedUserObj.id || filterAssignedTo;
    }
    return filterAssignedTo;
  }, [filterAssignedTo, selectedUserObj]);

  // Admin Assignment modal state
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [assignTargetUserId, setAssignTargetUserId] = useState('');
  const [assignTargetUserEmail, setAssignTargetUserEmail] = useState('');
  const [assignTargetVisibility, setAssignTargetVisibility] = useState<'visible' | 'hidden'>('visible');

  const assignLeadsMutation = useMutation({
    mutationFn: async ({
      userId,
      userEmail,
      visibility,
    }: {
      userId: string | null;
      userEmail: string | null;
      visibility: string;
    }) => {
      const res = await api.post('/leads/assign', {
        lead_ids: Array.from(selectedIds),
        user_id: userId,
        user_email: userEmail,
        visibility,
      });
      return res.data;
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      setIsAssignModalOpen(false);
      setSelectedIds(new Set());
      toast.success(`Successfully assigned ${res.modified_count ?? selectedIds.size} lead(s)!`);
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.detail || 'Failed to assign leads');
    },
  });

  const updateVisibilityMutation = useMutation({
    mutationFn: async (visibility: string) => {
      const res = await api.post('/leads/visibility', {
        lead_ids: Array.from(selectedIds),
        visibility,
      });
      return res.data;
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      setSelectedIds(new Set());
      toast.success(`Visibility updated to "${res.visibility}" for ${res.modified_count ?? selectedIds.size} lead(s)!`);
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.detail || 'Failed to update visibility');
    },
  });

  const impersonatedEmail = typeof window !== 'undefined' ? localStorage.getItem('impersonated_target_email') : '';
  const activeUserEmail = (impersonatedEmail || userProfile?.email || authUser?.email || '').toLowerCase();
  const isEasyAdServerEnabled = Boolean(
    userProfile
      ? userProfile.easyadserver_access
      : (authUser as any)?.easyadserver_access
  );

  const {
    data: easyAdServerStatus,
    isFetching: isEasyAdServerStatusFetching,
    refetch: refetchEasyAdServerStatus,
  } = useQuery({
    queryKey: ['easyadserver-status'],
    queryFn: async () => {
      try {
        const res = await api.get('/easyadserver/status');
        return res.data;
      } catch {
        return null;
      }
    },
    enabled: isEasyAdServerEnabled && showEasyAdServerModal,
    staleTime: 0,
    refetchOnMount: 'always',
  });

  // Restore any active background EasyAdServer job on page load
  useEffect(() => {
    if (!isEasyAdServerEnabled) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get('/easyadserver/active-job');
        if (!cancelled && res.data?.active && res.data?.job?.job_id) {
          setActiveEasJobId(res.data.job.job_id);
          setEasJobProgress(res.data.job);
          setIsSendingToEasyAdServer(true);
          setIsEasyAdServerMinimized(true);
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isEasyAdServerEnabled]);

  // Poll background EasyAdServer job progress
  useEffect(() => {
    if (!activeEasJobId) return;
    let cancelled = false;
    const interval = setInterval(async () => {
      try {
        const res = await api.get(`/easyadserver/jobs/${activeEasJobId}`);
        if (cancelled) return;
        const job = res.data;
        setEasJobProgress(job);

        if (job.status === 'COMPLETED' || job.status === 'FAILED' || job.status === 'CANCELLED') {
          clearInterval(interval);
          setActiveEasJobId(null);
          setIsSendingToEasyAdServer(false);
          setIsCancellingEasJob(false);
          setEasyAdServerResult(job);

          if (job.status === 'CANCELLED') {
            toast.info('EasyAdServer dispatch cancelled', {
              description: `${job.successful_count || 0} sent before cancellation.`,
            });
            queryClient.invalidateQueries({ queryKey: ['leads'] });
            queryClient.invalidateQueries({ queryKey: ['leadsSummary'] });
            refetchEasyAdServerStatus();
          } else if (job.status === 'COMPLETED' && job.successful_count > 0) {
            toast.success('Leads dispatched to EasyAdServer!', {
              description: `${job.successful_count} sent successfully${job.failed_count > 0 ? `, ${job.failed_count} failed` : ''}${job.skipped_count > 0 ? `, ${job.skipped_count} skipped` : ''}.`,
              duration: 5000,
            });
            queryClient.invalidateQueries({ queryKey: ['leads'] });
            queryClient.invalidateQueries({ queryKey: ['leadsSummary'] });
            refetchEasyAdServerStatus();
          } else if (job.status === 'COMPLETED' && job.skipped_count > 0 && job.failed_count === 0) {
            toast.info('All requested leads were skipped because they were already dispatched previously.');
          } else {
            toast.error(job.message || 'Failed to dispatch leads to EasyAdServer.');
          }
        }
      } catch {
        // keep polling on transient network error
      }
    }, 1500);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [activeEasJobId, queryClient, refetchEasyAdServerStatus]);

  const handleSendToEasyAdServer = (singleLead?: any) => {
    if (singleLead) {
      setSingleLeadTarget(singleLead);
      setEasyAdServerMode('selected');
    } else {
      setSingleLeadTarget(null);
      setEasyAdServerMode(selectedIds.size > 0 ? 'selected' : 'all');
    }
    if (!activeEasJobId) {
      setEasyAdServerResult(null);
      setEasJobProgress(null);
    }
    setIsEasyAdServerMinimized(false);
    setShowEasyAdServerModal(true);
    if (isEasyAdServerEnabled) {
      setTimeout(() => refetchEasyAdServerStatus(), 0);
    }
  };

  const handleCancelEasJob = async () => {
    if (!activeEasJobId || isCancellingEasJob) return;
    setIsCancellingEasJob(true);
    try {
      await api.post(`/easyadserver/jobs/${activeEasJobId}/cancel`);
      toast.info('Cancelling EasyAdServer dispatch...');
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || 'Failed to cancel EasyAdServer dispatch.');
      setIsCancellingEasJob(false);
    }
  };

  const handleConfirmSendToEasyAdServer = async () => {
    setIsSendingToEasyAdServer(true);
    setEasyAdServerResult(null);
    setEasJobProgress(null);
    try {
      const isSingle = Boolean(singleLeadTarget);
      const payload: any = {
        skip_already_sent: isSingle ? false : skipAlreadySent,
        background: !isSingle,
      };

      if (singleLeadTarget) {
        payload.lead_id = singleLeadTarget._id || singleLeadTarget.id;
      } else if (easyAdServerMode === 'selected') {
        if (selectedIds.size === 0) {
          toast.error('Please select at least one lead from the table.');
          setIsSendingToEasyAdServer(false);
          return;
        }
        payload.lead_ids = Array.from(selectedIds);
      } else {
        payload.send_all = true;
      }

      const res = await api.post('/easyadserver/send', payload);
      const data = res.data;

      if (data.background && data.job_id) {
        setActiveEasJobId(data.job_id);
        setEasJobProgress({
          job_id: data.job_id,
          status: 'RUNNING',
          total_requested: data.total_requested ?? 0,
          total_to_send: data.total_to_send ?? data.total_requested ?? 0,
          processed_count: 0,
          successful_count: 0,
          failed_count: 0,
          skipped_count: data.skipped_count ?? 0,
          message: data.message,
        });
        toast.info('EasyAdServer dispatch started in background', {
          description: 'You can minimize this window and continue working.',
        });
        return;
      }

      setEasyAdServerResult(data);
      setIsSendingToEasyAdServer(false);

      if (data.successful_count > 0) {
        toast.success(`Leads dispatched to EasyAdServer!`, {
          description: `${data.successful_count} sent successfully${data.failed_count > 0 ? `, ${data.failed_count} failed` : ''}${data.skipped_count > 0 ? `, ${data.skipped_count} skipped` : ''}.`,
          duration: 5000,
        });
        queryClient.invalidateQueries({ queryKey: ['leads'] });
        queryClient.invalidateQueries({ queryKey: ['leadsSummary'] });
        refetchEasyAdServerStatus();
      } else if (data.skipped_count > 0 && data.failed_count === 0) {
        toast.info('All requested leads were skipped because they were already dispatched previously.');
      } else {
        toast.error(data.message || 'Failed to dispatch leads to EasyAdServer.');
      }
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || 'Failed to send leads to EasyAdServer.';
      toast.error(msg);
      setIsSendingToEasyAdServer(false);
    }
  };

  // Distinct filter options (locations, categories, statuses) from existing leads
  const { data: filterOptionsData } = useQuery<LeadFilterOptions>({
    queryKey: ['leadFilterOptions'],
    queryFn: async () => {
      try {
        const res = await api.get('/leads/filter-options');
        return res.data;
      } catch {
        return { cities: [], states: [], locations: [], categories: [], statuses: [] };
      }
    },
    staleTime: 60000,
  });

  // Available campaigns for dropdown and lookup
  const { data: campaignOptionsData } = useQuery({
    queryKey: ['campaignOptions'],
    queryFn: async () => {
      try {
        const res = await api.get('/search/sessions?limit=50&sort_by=newest');
        return (res.data?.data || []) as SearchSession[];
      } catch {
        return [];
      }
    },
    staleTime: 30000,
  });

  // Sync activeSession with URL job_id parameter
  useEffect(() => {
    if (urlJobId) {
      if (!activeSession || (activeSession.job_id !== urlJobId && activeSession.id !== urlJobId)) {
        const found = campaignOptionsData?.find(c => (c.job_id || c.id) === urlJobId);
        if (found) {
          setActiveSession(found);
        } else {
          api.get(`/search/sessions/${urlJobId}`)
            .then((res) => {
              if (res.data?.data) {
                setActiveSession(res.data.data);
              }
            })
            .catch(() => {
              setActiveSession({
                id: urlJobId,
                job_id: urlJobId,
                keyword: 'Campaign Leads',
                country: '',
                state: '',
                city: '',
                area: '',
                provider: 'Google Maps',
                search_date: '',
                search_time: '',
                duration_seconds: 0,
                status: 'COMPLETED',
                progress: 100,
                requested_leads: 0,
                total_found: 0,
                total_saved: 0,
                leads_count: 0,
                accepted_leads: 0,
                duplicate_leads: 0,
                failed_leads: 0,
                ai_analysis_completed: 0,
                ai_analysis_pending: 0,
                created_at: '',
              });
            });
        }
      }
    }
  }, [urlJobId, campaignOptionsData]);



  // Construct current leads URL preserving search, filters, pagination, and campaign context
  const buildCurrentLeadsUrl = useCallback(() => {
    const params = new URLSearchParams();
    if (page > 0) params.set('page', page.toString());
    if (limit !== 10) params.set('limit', limit.toString());
    if (debouncedSearch) params.set('keyword', debouncedSearch);
    if (activeSession?.job_id) params.set('job_id', activeSession.job_id);
    if (datePreset && datePreset !== 'all') params.set('date_preset', datePreset);
    if (dateFrom) params.set('date_from', dateFrom);
    if (dateTo) params.set('date_to', dateTo);
    if (filterLocation.state) params.set('state', filterLocation.state);
    if (filterLocation.district) params.set('district', filterLocation.district);
    if (filterLocation.city) params.set('city', filterLocation.city);
    if (filterLocation.area) params.set('area', filterLocation.area);
    if (filterCategory) params.set('category', filterCategory);
    if (hasWebsite === 'yes') params.set('has_website', 'true');
    if (hasWebsite === 'no') params.set('has_website', 'false');
    if (hasPhone === 'yes') params.set('has_phone', 'true');
    if (hasPhone === 'no') params.set('has_phone', 'false');
    if (filterAssignedTo) params.set('assigned_to', filterAssignedTo);
    if (filterIsAutoLead === 'auto') params.set('is_auto_lead', 'true');
    if (filterIsAutoLead === 'manual') params.set('is_auto_lead', 'false');
    if (sortBy && sortBy !== 'created_at') params.set('sort_by', sortBy);
    if (sortOrder !== -1) params.set('sort_order', sortOrder.toString());

    const qs = params.toString();
    return `/dashboard/leads${qs ? `?${qs}` : ''}`;
  }, [page, limit, debouncedSearch, activeSession?.job_id, datePreset, dateFrom, dateTo, filterLocation, filterCategory, hasWebsite, hasPhone, filterAssignedTo, filterIsAutoLead, sortBy, sortOrder]);

  // Keep browser address bar synchronized with current filters & pagination
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const targetUrl = buildCurrentLeadsUrl();
      const currentUrl = window.location.pathname + window.location.search;
      if (targetUrl !== currentUrl) {
        window.history.replaceState(null, '', targetUrl);
      }
    }
  }, [buildCurrentLeadsUrl]);

  // Real-time WebSocket connection to receive instant AI analysis updates
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const token = localStorage.getItem('access_token') || sessionStorage.getItem('access_token') || '';
    const wsBase = API_BASE_URL.replace(/^http/, 'ws').replace(/\/api\/v1\/?$/, '');
    const wsUrl = `${wsBase}/api/v1/ws/analysis-updates?token=${token}`;

    let ws: WebSocket | null = null;
    let reconnectTimeout: any = null;
    let isMounted = true;
    let hasConnectedBefore = false;

    const TERMINAL_SUCCESS_TYPES = new Set([
      'completed',
      'LEAD_COMPLETED',
      'AI_ANALYSIS_COMPLETED',
      'analysis_completed',
      'PARTIAL_SUCCESS',
    ]);
    const TERMINAL_FAILED_TYPES = new Set(['failed', 'LEAD_FAILED']);

    const connect = () => {
      try {
        ws = new WebSocket(wsUrl);

        ws.onopen = () => {
          if (hasConnectedBefore) {
            // Recover any events missed during temporary disconnection
            queryClient.invalidateQueries({ queryKey: ['leads'] });
            queryClient.invalidateQueries({ queryKey: ['leadsSummary'] });
            queryClient.invalidateQueries({ queryKey: ['activeBulkQueues'] });
          }
          hasConnectedBefore = true;
        };

        ws.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data);
            const eventType = String(payload.type || payload.event_type || '');
            if (eventType === 'heartbeat' || eventType === 'pong') return;

            const stageStatus = String(payload.stage_status || payload.status || '').toLowerCase();
            const isBulkEvent =
              ['bulk_progress', 'bulk_completed', 'BULK_QUEUE_CREATED', 'BULK_QUEUE_STARTED', 'BULK_QUEUE_COMPLETED', 'queue_completed'].includes(eventType) ||
              /bulk/i.test(eventType);

            // 1. Update activeBulkQueues cache in-place for instant header/banner sync
            if (isBulkEvent && payload.queue_id) {
              queryClient.setQueryData(['activeBulkQueues'], (oldQueues: any) => {
                if (!Array.isArray(oldQueues)) return oldQueues;
                return oldQueues.map((q: any) => {
                  if (String(q.id || q._id) !== String(payload.queue_id)) return q;
                  if (eventType === 'bulk_completed' || eventType === 'BULK_QUEUE_COMPLETED') {
                    return {
                      ...q,
                      status: 'COMPLETED',
                      overall_progress: 100,
                      running_jobs: 0,
                      pending_jobs: 0,
                      completed_jobs: payload.summary?.websites_analyzed ?? q.completed_jobs,
                      failed_jobs: payload.summary?.failed ?? q.failed_jobs,
                    };
                  }
                  return {
                    ...q,
                    status: payload.status || q.status,
                    completed_jobs: typeof payload.completed === 'number' ? payload.completed : q.completed_jobs,
                    failed_jobs: typeof payload.failed === 'number' ? payload.failed : q.failed_jobs,
                    skipped_jobs: typeof payload.skipped === 'number' ? payload.skipped : q.skipped_jobs,
                    running_jobs: typeof payload.running === 'number' ? payload.running : q.running_jobs,
                    pending_jobs: typeof payload.queued === 'number' ? payload.queued : q.pending_jobs,
                    overall_progress: typeof payload.progress === 'number' ? payload.progress : q.overall_progress,
                  };
                });
              });

              if (eventType === 'bulk_completed' || eventType === 'BULK_QUEUE_COMPLETED' || eventType === 'BULK_QUEUE_CREATED') {
                queryClient.invalidateQueries({ queryKey: ['activeBulkQueues'] });
                queryClient.invalidateQueries({ queryKey: ['leads'] });
                queryClient.invalidateQueries({ queryKey: ['leadsSummary'] });
                queryClient.invalidateQueries({ queryKey: ['leadPermissionsQuota'] });
              }
            }

            // 2. Targeted in-place row update for affected lead_id / lead_ids
            const targetIds = new Set<string>();
            if (payload.lead_id) targetIds.add(String(payload.lead_id));
            if (payload.leadId) targetIds.add(String(payload.leadId));
            if (Array.isArray(payload.lead_ids)) {
              for (const id of payload.lead_ids) {
                if (id) targetIds.add(String(id));
              }
            }

            if (targetIds.size > 0) {
              const isSuccess = TERMINAL_SUCCESS_TYPES.has(eventType) || stageStatus === 'success' || stageStatus === 'completed';
              const isFailure = TERMINAL_FAILED_TYPES.has(eventType) || stageStatus === 'failed';
              const nextStatus = isSuccess ? 'Completed' : isFailure ? 'Failed' : 'Running';
              const nextProgress = isSuccess ? 100 : isFailure ? 0 : typeof payload.progress === 'number' ? Math.round(payload.progress) : undefined;
              const incomingTs = payload.timestamp ? Date.parse(String(payload.timestamp)) : Date.now();
              const incomingIso = payload.timestamp || new Date().toISOString();

              queryClient.setQueriesData({ queryKey: ['leads'] }, (oldData: any) => {
                if (!oldData || !Array.isArray(oldData.data)) return oldData;
                let changed = false;
                const nextRows = oldData.data.map((row: any) => {
                  if (!targetIds.has(String(row._id))) return row;
                  const existingTs = Date.parse(String(row.ai_analysis?.updated_at || row.updated_at || 0)) || 0;
                  if (Number.isFinite(incomingTs) && existingTs > incomingTs) return row;
                  changed = true;
                  const prevAi = row.ai_analysis || {};
                  return {
                    ...row,
                    updated_at: incomingIso,
                    ai_analysis: {
                      ...prevAi,
                      analysis_status: nextStatus,
                      status: nextStatus,
                      progress: nextProgress !== undefined ? nextProgress : prevAi.progress,
                      stage: payload.stage || prevAi.stage,
                      error_message: isFailure ? (payload.message || payload.error || 'Analysis failed') : (isSuccess ? null : prevAi.error_message),
                      updated_at: incomingIso,
                    },
                  };
                });
                return changed ? { ...oldData, data: nextRows } : oldData;
              });

              if (isSuccess || isFailure) {
                setAnalyzingLeadIds((prev) => {
                  const next = new Set(prev);
                  targetIds.forEach((id) => next.delete(id));
                  return next;
                });
                // Sync full AI score / summary / lifecycle in background without resetting table state
                queryClient.invalidateQueries({ queryKey: ['leads'] });
                queryClient.invalidateQueries({ queryKey: ['leadsSummary'] });
              }
            }
          } catch { }
        };

        ws.onclose = () => {
          if (isMounted) {
            reconnectTimeout = setTimeout(connect, 5000);
          }
        };

        ws.onerror = () => {
          ws?.close();
        };
      } catch {
        if (isMounted) {
          reconnectTimeout = setTimeout(connect, 5000);
        }
      }
    };

    connect();

    return () => {
      isMounted = false;
      if (reconnectTimeout) clearTimeout(reconnectTimeout);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [queryClient]);

  const handleClearSession = () => {
    setActiveSession(null);
    setPage(0);
    router.replace('/dashboard/leads');
    queryClient.invalidateQueries({ queryKey: ['leads'] });
  };

  const clearAllFilters = () => {
    setSearchQuery('');
    setDebouncedSearch('');
    setPage(0);
    setActiveSession(null);
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setFilterLocation(EMPTY_LOCATION);
    setFilterCategory('');
    setHasWebsite('all');
    setHasPhone('all');
    setFilterAssignedTo('');
    setFilterIsAutoLead('all');
    setLifecycleStatus('all');
    setDuplicateFilter('all');
    setEasStatusFilter('all');
    setSortBy('created_at');
    setSortOrder(-1);
    router.replace('/dashboard/leads');
  };

  const isQueueActive = useCallback((q: any) => {
    const status = (q.status || '').toUpperCase();
    if (['COMPLETED', 'SUCCESS', 'PARTIAL_SUCCESS', 'FAILED', 'CANCELLED', 'SKIPPED'].includes(status)) {
      return false;
    }
    const total = Number(q.total_jobs || 0);
    const completed = Number(q.completed_jobs || 0);
    const failed = Number(q.failed_jobs || 0);
    const skipped = Number(q.skipped_jobs || 0);
    const done = completed + failed + skipped;
    const running = Number(q.running_jobs || 0);
    const pending = Number(q.pending_jobs || 0);

    // If all jobs are processed and none are running/pending, it is done!
    if (total > 0 && done >= total && running === 0 && pending === 0) {
      return false;
    }

    return ['RUNNING', 'PENDING', 'PAUSED'].includes(status) || running > 0 || pending > 0;
  }, []);

  // Check backend for active bulk queues to restore state on navigation/refresh
  const { data: bulkQueuesData } = useQuery({
    queryKey: ['activeBulkQueues'],
    queryFn: async () => {
      try {
        const res = await api.get('/ai-analysis/bulk/queues');
        return res.data || [];
      } catch {
        return [];
      }
    },
    refetchInterval: (query: any) => {
      const queues = query.state.data || [];
      const hasActive = queues.some(isQueueActive);
      return hasActive ? 3000 : 30000;
    },
  });

  const activeBulkQueue = Array.isArray(bulkQueuesData)
    ? bulkQueuesData.find(isQueueActive)
    : null;

  // Auto-restore or auto-dismiss bulk queue ID when active bulk queue state changes
  useEffect(() => {
    if (activeBulkQueue && !bulkQueueId) {
      setBulkQueueId(activeBulkQueue.id);
      setBulkQueueName(activeBulkQueue.name || 'Bulk AI Website Analysis');
      setBulkMinimized(true);
    } else if (!activeBulkQueue && bulkQueueId) {
      setBulkQueueId(null);
      setBulkMinimized(false);
    }
  }, [activeBulkQueue, bulkQueueId]);

  const appendLeadFilterParams = useCallback(
    (params: URLSearchParams, opts?: { includeStageAndDup?: boolean }) => {
      const includeStageAndDup = opts?.includeStageAndDup ?? true;
      const { isoFrom, isoTo } = computeDateIsoRange(datePreset, dateFrom, dateTo);
      if (activeSession?.job_id) params.append('job_id', activeSession.job_id);
      if (urlCampaignId) params.append('campaign_id', urlCampaignId);
      if (debouncedSearch.trim()) params.append('keyword', debouncedSearch.trim());
      if (isoFrom) params.append('date_from', isoFrom);
      if (isoTo) params.append('date_to', isoTo);
      if (filterLocation.state) params.append('state', filterLocation.state);
      if (filterLocation.district) params.append('district', filterLocation.district);
      if (filterLocation.city) params.append('city', filterLocation.city);
      if (filterLocation.area) params.append('area', filterLocation.area);
      if (filterCategory) params.append('category', filterCategory);
      if (hasWebsite === 'yes') params.append('has_website', 'true');
      if (hasWebsite === 'no') params.append('has_website', 'false');
      if (hasPhone === 'yes') params.append('has_phone', 'true');
      if (hasPhone === 'no') params.append('has_phone', 'false');
      if (filterAssignedTo) params.append('assigned_to', filterAssignedTo);
      if (filterIsAutoLead === 'auto') params.append('is_auto_lead', 'true');
      if (filterIsAutoLead === 'manual') params.append('is_auto_lead', 'false');
      if (includeStageAndDup) {
        if (lifecycleStatus !== 'all') params.append('lifecycle_status', lifecycleStatus);
        if (duplicateFilter === 'duplicates') params.append('is_duplicate', 'true');
        if (duplicateFilter === 'unique') params.append('is_duplicate', 'false');
        if (easStatusFilter !== 'all') params.append('eas_status', easStatusFilter);
      }
    },
    [
      activeSession?.job_id,
      urlCampaignId,
      debouncedSearch,
      datePreset,
      dateFrom,
      dateTo,
      filterLocation,
      filterCategory,
      hasWebsite,
      hasPhone,
      filterAssignedTo,
      filterIsAutoLead,
      lifecycleStatus,
      duplicateFilter,
      easStatusFilter,
    ]
  );

  const { data: permissionsQuota } = useQuery({
    queryKey: ['leadPermissionsQuota'],
    queryFn: async () => {
      const res = await api.get('/leads/permissions-quota');
      return res.data;
    },
    staleTime: 30000,
  });

  const { data: summaryData, isLoading: isSummaryLoading } = useQuery<{
    total: number;
    discovered: number;
    enriched: number;
    qualified: number;
    contacted: number;
    excluded: number;
    duplicates: number;
    eas_sent?: number;
    eas_failed?: number;
    eas_pending?: number;
  }>({
    queryKey: [
      'leadsSummary',
      debouncedSearch,
      activeSession?.job_id,
      urlCampaignId,
      datePreset,
      dateFrom,
      dateTo,
      filterLocation,
      filterCategory,
      hasWebsite,
      hasPhone,
      filterAssignedTo,
      filterIsAutoLead,
    ],
    queryFn: async () => {
      const params = new URLSearchParams();
      appendLeadFilterParams(params, { includeStageAndDup: false });
      const res = await api.get(`/leads/summary?${params.toString()}`);
      return res.data;
    },
    staleTime: 10000,
  });

  // Main leads query with automatic backend sync
  const { data, isLoading, isFetching, isPlaceholderData, isError, refetch: refetchLeads } = useQuery({
    queryKey: [
      'leads',
      page,
      limit,
      debouncedSearch,
      activeSession?.job_id,
      urlCampaignId,
      datePreset,
      dateFrom,
      dateTo,
      filterLocation,
      filterCategory,
      hasWebsite,
      hasPhone,
      filterAssignedTo,
      filterIsAutoLead,
      lifecycleStatus,
      duplicateFilter,
      easStatusFilter,
      sortBy,
      sortOrder
    ],
    queryFn: async () => {
      const params = new URLSearchParams({
        skip: (page * limit).toString(),
        limit: limit.toString(),
        sort_by: sortBy,
        sort_order: sortOrder.toString(),
      });
      appendLeadFilterParams(params);

      const res = await api.get(`/leads?${params.toString()}`);
      return res.data;
    },
    placeholderData: keepPreviousData,
    // Auto-poll every 4s while any analysis is non-terminal or bulk is active, else 30s
    refetchInterval: (query: any) => {
      const currentLeads = query.state.data?.data || [];
      const hasActiveLead = currentLeads.some((l: any) => getLeadAnalysisState(l).isActive);
      return hasActiveLead || Boolean(activeBulkQueue) ? 4000 : 30000;
    },
    refetchIntervalInBackground: false,
  });

  const leads = data?.data || [];
  const total = data?.total || 0;
  const isFiltering = isLoading || (isFetching && isPlaceholderData);
  const totalPages = Math.ceil(total / limit) || 1;

  const toggleSelectAll = () => {
    if (selectedIds.size === leads.length && leads.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(leads.map((l: any) => l._id)));
    }
  };

  const toggleSelect = (id: string) => {
    const newSet = new Set(selectedIds);
    if (newSet.has(id)) newSet.delete(id);
    else newSet.add(id);
    setSelectedIds(newSet);
  };

  // Start individual AI analysis with immediate backend trigger and optimistic UI update
  const handleStartAnalysis = async (lead: any, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!lead.website) {
      toast.error('Cannot analyze: Lead has no website available');
      return;
    }
    const leadId = lead._id;
    setAnalysisStartedAt(prev => ({ ...prev, [leadId]: Date.now() }));
    setStartingAnalysisId(leadId);
    setAnalyzingLeadIds(prev => new Set(prev).add(leadId));
    try {
      const res = await api.post(`/leads/${leadId}/start-analysis`);
      const resData = res.data;
      if (resData?.worker_id === 'skipped') {
        setAnalysisStartedAt(prev => {
          const next = { ...prev };
          delete next[leadId];
          return next;
        });
        setAnalyzingLeadIds(prev => {
          const next = new Set(prev);
          next.delete(leadId);
          return next;
        });
        toast.info('Analysis skipped: No professional website available for this lead');
      } else {
        toast.success('AI Analysis started', {
          description: `Analysis queued for ${lead.name || lead.business_name || 'lead'}.`
        });

        // Invalidate queries so fresh backend telemetry syncs immediately
        queryClient.invalidateQueries({ queryKey: ['leads'] });
        queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
      }
    } catch (err: any) {
      setAnalysisStartedAt(prev => {
        const next = { ...prev };
        delete next[leadId];
        return next;
      });
      setAnalyzingLeadIds(prev => {
        const next = new Set(prev);
        next.delete(leadId);
        return next;
      });
      toast.error(err?.response?.data?.detail || 'Failed to start AI analysis');
    } finally {
      setStartingAnalysisId(null);
    }
  };

  // Clear local tracking as soon as the backend confirms a terminal state
  useEffect(() => {
    if (analyzingLeadIds.size > 0 && leads.length > 0) {
      leads.forEach((l: any) => {
        if (!analyzingLeadIds.has(l._id)) return;
        const state = getLeadAnalysisDisplayState(l, {
          isTracked: true,
          ignoreTerminalBefore: analysisStartedAt[l._id],
        });
        if (state.isTerminal) {
          setAnalysisStartedAt(prev => {
            const next = { ...prev };
            delete next[l._id];
            return next;
          });
          setAnalyzingLeadIds(prev => {
            const next = new Set(prev);
            next.delete(l._id);
            return next;
          });
        }
      });
    }
  }, [leads, analyzingLeadIds, analysisStartedAt]);

  // Navigate to individual lead detail page
  const handleOpenLeadDetail = (leadId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const returnUrl = buildCurrentLeadsUrl();
    router.push(`/dashboard/leads/detail?id=${leadId}&returnUrl=${encodeURIComponent(returnUrl)}`);
  };

  const [selectAllLoading, setSelectAllLoading] = useState(false);
  const [selectAllError, setSelectAllError] = useState<string | null>(null);

  const handleSelectAllMatching = async () => {
    setSelectAllLoading(true);
    setSelectAllError(null);
    try {
      const params = new URLSearchParams();
      appendLeadFilterParams(params);
      const res = await api.get(`/leads/ids?${params.toString()}`);
      setSelectedIds(new Set(res.data?.data || []));
      toast.success(`Selected ${res.data?.total || 0} leads`);
    } catch {
      setSelectAllError('Failed to select all leads. Please try again.');
    } finally {
      setSelectAllLoading(false);
    }
  };

  const [bulkConfirmDialog, setBulkConfirmDialog] = useState<{
    type: 'delete' | 'lifecycle';
    lifecycleStatus?: string;
    verifyNow?: boolean;
  } | null>(null);

  const bulkDeleteMutation = useMutation({
    mutationFn: async () => {
      await api.post('/leads/bulk-delete', { lead_ids: Array.from(selectedIds) });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leadsSummary'] });
      setSelectedIds(new Set());
      setBulkConfirmDialog(null);
      toast.success('Leads deleted successfully');
    }
  });

  const createLeadMutation = useMutation({
    mutationFn: async (payload: typeof newLeadForm) => {
      const res = await api.post('/leads', payload);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      setIsAddLeadOpen(false);
      setNewLeadForm({
        name: '',
        phone: '',
        email: '',
        website: '',
        category: '',
        city: '',
        state: '',
        address: ''
      });
      toast.success('Lead created successfully');
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.detail || 'Failed to create lead');
    }
  });

  const handleBulkQueueCompletion = async () => {
    setBulkQueueId(null);
    setBulkMinimized(false);

    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['leads'], refetchType: 'active' }),
      queryClient.invalidateQueries({ queryKey: ['lead'], refetchType: 'active' }),
      queryClient.invalidateQueries({ queryKey: ['leadAnalysisSummary'], refetchType: 'active' }),
      queryClient.invalidateQueries({ queryKey: ['activeBulkQueues'], refetchType: 'active' }),
    ]);

    await queryClient.refetchQueries({ queryKey: ['leads'], type: 'active' });

    toast.success('Bulk AI Analysis Completed', {
      description: 'Bulk website analysis has finished. Your leads table has been updated.',
      duration: 6000,
    });
  };

  const buildBulkFilters = () => {
    const f: Record<string, string | boolean> = {};
    const { isoFrom, isoTo } = computeDateIsoRange(datePreset, dateFrom, dateTo);
    if (activeSession?.job_id) f.job_id = activeSession.job_id;
    if (debouncedSearch.trim()) f.keyword = debouncedSearch.trim();
    if (isoFrom) f.date_from = isoFrom;
    if (isoTo) f.date_to = isoTo;
    if (filterLocation.state) f.state = filterLocation.state;
    if (filterLocation.district) f.district = filterLocation.district;
    if (filterLocation.city) f.city = filterLocation.city;
    if (filterLocation.area) f.area = filterLocation.area;
    if (filterCategory) f.category = filterCategory;
    if (filterAssignedTo) f.assigned_to = filterAssignedTo;
    if (filterIsAutoLead === 'auto') f.is_auto_lead = true;
    if (filterIsAutoLead === 'manual') f.is_auto_lead = false;
    return f;
  };

  const bulkLifecycleMutation = useMutation({
    mutationFn: async (payload: { lifecycle_status: string; verify_now?: boolean; excluded_reason?: string }) => {
      const res = await api.post('/leads/bulk-lifecycle', {
        lead_ids: Array.from(selectedIds),
        ...payload,
      });
      return res.data;
    },
    onSuccess: (res: any) => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leadsSummary'] });
      setSelectedIds(new Set());
      setBulkConfirmDialog(null);
      toast.success(`Updated ${res.modified_count ?? selectedIds.size} lead(s) to "${res.lifecycle_status}"`);
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.detail || 'Failed to update lead stage');
    },
  });

  const detectDuplicatesMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post('/leads/detect-duplicates');
      return res.data;
    },
    onSuccess: (res: any) => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leadsSummary'] });
      toast.success(`Scanned ${res.scanned} leads: ${res.duplicates_flagged} duplicate(s) flagged.`);
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.detail || 'Duplicate scan failed');
    },
  });

  const openBulkModal = () => {
    if (permissionsQuota && !permissionsQuota.can_bulk_analyze) {
      toast.error(
        permissionsQuota.role === 'VIEWER'
          ? 'Viewers do not have permission to run bulk AI analysis.'
          : `Daily AI analysis quota reached (${permissionsQuota.daily_analysis_used}/${permissionsQuota.daily_analysis_limit}).`
      );
      return;
    }
    if (activeBulkQueue) {
      setBulkQueueId(activeBulkQueue.id);
      setBulkQueueName(activeBulkQueue.name || 'Bulk AI Website Analysis');
      setBulkMinimized(false);
      return;
    }
    setBulkQueueId(null);
    setBulkModalNonce(n => n + 1);
    setBulkModalOpen(true);
  };

  const handleBulkStarted = (queueId: string, name: string) => {
    setBulkModalOpen(false);
    setBulkQueueName(name);
    setBulkQueueId(queueId);
    setBulkMinimized(false);
    queryClient.invalidateQueries({ queryKey: ['activeBulkQueues'] });
    queryClient.invalidateQueries({ queryKey: ['leadPermissionsQuota'] });
  };

  const handleExport = async (format: string, customColumns?: string[]) => {
    if (permissionsQuota && !permissionsQuota.can_bulk_export) {
      toast.error('You do not have permission to export leads.');
      return;
    }
    try {
      const params = new URLSearchParams({ format });
      if (selectedIds.size > 0) params.append('lead_ids', Array.from(selectedIds).join(','));
      if (lifecycleStatus !== 'all') params.append('lifecycle_status', lifecycleStatus);
      if (customColumns && customColumns.length > 0) params.append('columns', customColumns.join(','));
      const res = await api.get(`/leads/export?${params.toString()}`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      link.href = url;
      const date = new Date().toISOString().split('T')[0];
      link.setAttribute('download', `leads_export_${date}.${format === 'excel' ? 'xlsx' : 'csv'}`);
      document.body.appendChild(link);
      link.click();
      link.parentNode?.removeChild(link);
      toast.success(`Leads exported to ${format.toUpperCase()} successfully`);
    } catch {
      toast.error('Failed to export leads');
    }
  };

  // Avatar palette
  const avatarPalettes = [
    { bg: 'bg-rose-50 text-rose-600 border-rose-100' },
    { bg: 'bg-blue-50 text-blue-600 border-blue-100' },
    { bg: 'bg-emerald-50 text-emerald-600 border-emerald-100' },
    { bg: 'bg-purple-50 text-purple-600 border-purple-100' },
    { bg: 'bg-amber-50 text-amber-600 border-amber-100' },
    { bg: 'bg-teal-50 text-teal-600 border-teal-100' },
  ];

  return (
    <div className="w-full space-y-5 pb-12">
      {/* Lead Analysis Drawer (Only opens when AI Insights or Analyzing is clicked) */}
      <LeadAnalysisDrawer
        isOpen={drawerOpen}
        leadId={selectedDrawerLead?._id || null}
        initialLead={selectedDrawerLead}
        autoStartAnalysis={drawerAutoStart}
        onClose={() => {
          setDrawerOpen(false);
          setSelectedDrawerLead(null);
          setDrawerAutoStart(false);
        }}
        onAnalysisComplete={handleSingleAnalysisComplete}
      />

      {/* Enterprise Lead Detail Drawer (Sections A-G) */}
      <LeadDetailDrawer
        isOpen={Boolean(detailDrawerLead)}
        leadId={detailDrawerLead?._id || null}
        initialLead={detailDrawerLead}
        onClose={() => setDetailDrawerLead(null)}
        onOpenFullPage={(id) => {
          setDetailDrawerLead(null);
          handleOpenLeadDetail(id);
        }}
        onStartAnalysis={(targetLead) => handleStartAnalysis(targetLead)}
        onOpenAnalysisTelemetry={(targetLead) => handleOpenAnalysisDrawer(targetLead, false)}
        canEditLifecycle={!permissionsQuota || permissionsQuota.can_edit_lifecycle}
      />

      {/* Bulk Analysis Live Monitor */}
      {bulkQueueId && (
        <BulkAIAnalysisMonitor
          queueId={bulkQueueId}
          queueName={bulkQueueName}
          isMinimized={bulkMinimized}
          onMinimizeChange={setBulkMinimized}
          onClose={() => {
            setBulkQueueId(null);
            setBulkMinimized(false);
            queryClient.invalidateQueries({ queryKey: ['leads'] });
            queryClient.invalidateQueries({ queryKey: ['activeBulkQueues'] });
          }}
          onComplete={handleBulkQueueCompletion}
        />
      )}

      {/* Bulk Analysis Modal */}
      <BulkAnalysisModal
        key={bulkModalNonce}
        isOpen={bulkModalOpen}
        onClose={() => setBulkModalOpen(false)}
        onStarted={handleBulkStarted}
        leadIds={selectedIds.size > 0 ? Array.from(selectedIds) : undefined}
        filters={selectedIds.size > 0 ? undefined : buildBulkFilters()}
        scopeLabel={selectedIds.size > 0 ? `${selectedIds.size} selected lead${selectedIds.size === 1 ? '' : 's'}` : 'all matching leads'}
      />

      {/* Search Campaigns Modal */}
      <SearchSessionsModal
        isOpen={sessionsModalOpen}
        onClose={() => setSessionsModalOpen(false)}
        activeJobId={activeSession?.job_id ?? null}
        onClearFilter={handleClearSession}
        onViewLeads={(session) => {
          setActiveSession(session);
          setSessionsModalOpen(false);
          setPage(0);
          router.replace(`/dashboard/leads?job_id=${session.job_id || session.id}`);
          queryClient.invalidateQueries({ queryKey: ['leads'] });
        }}
      />

      {/* EasyAdServer Live Integration Modal (Dynamic for all authorized users) */}
      {showEasyAdServerModal && !isEasyAdServerMinimized && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-2xl max-w-xl w-full p-6 space-y-5 animate-in zoom-in-95 max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-500 text-white flex items-center justify-center shadow-xs">
                  <Send className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900">Send to EasyAdServer</h3>
                    {easyAdServerStatus && (
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${easyAdServerStatus.has_token
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}>
                        {easyAdServerStatus.has_token ? 'API Connected' : 'Token Required'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
                    Dispatch verified lead data directly to EasyAdServer API.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setIsEasyAdServerMinimized(true)}
                  title="Minimize to background"
                  aria-label="Minimize EasyAdServer modal"
                  className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                >
                  <Minimize2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (isSendingToEasyAdServer || activeEasJobId) {
                      setIsEasyAdServerMinimized(true);
                    } else {
                      setShowEasyAdServerModal(false);
                      setEasyAdServerResult(null);
                      setEasJobProgress(null);
                      setSingleLeadTarget(null);
                    }
                  }}
                  title={isSendingToEasyAdServer || activeEasJobId ? 'Minimize to background' : 'Close'}
                  aria-label="Close EasyAdServer modal"
                  className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Warning if Admin has not configured token */}
            {easyAdServerStatus && !easyAdServerStatus.has_token && (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <span className="font-bold block">EasyAdServer Token Not Configured</span>
                  <p className="text-amber-800 text-[11px]">
                    The Administrator has enabled EasyAdServer for your account, but an API Token has not been set yet.
                    Please contact your Administrator to configure your token in the Admin Panel.
                  </p>
                </div>
              </div>
            )}

            {/* If Background Dispatch is Running */}
            {!easyAdServerResult && activeEasJobId && easJobProgress ? (
              <div className="space-y-4 animate-in fade-in">
                <div className="p-4 rounded-2xl bg-emerald-50/60 border border-emerald-200/80 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                      <span className="text-xs font-bold text-slate-800">Dispatching Leads in Background...</span>
                    </div>
                    <span className="text-xs font-extrabold text-emerald-700">
                      {easJobProgress.total_to_send > 0
                        ? `${Math.min(100, Math.round(((easJobProgress.processed_count || 0) / easJobProgress.total_to_send) * 100))}%`
                        : '0%'}
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-emerald-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-300"
                      style={{
                        width: `${easJobProgress.total_to_send > 0
                          ? Math.min(100, Math.round(((easJobProgress.processed_count || 0) / easJobProgress.total_to_send) * 100))
                          : 0}%`,
                      }}
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center">
                    <div className="p-2 rounded-xl bg-white border border-slate-200">
                      <span className="text-[10px] text-slate-400 block font-bold uppercase">To Send</span>
                      <span className="text-sm font-black text-slate-800">{easJobProgress.total_to_send ?? easJobProgress.total_requested ?? 0}</span>
                    </div>
                    <div className="p-2 rounded-xl bg-white border border-emerald-200">
                      <span className="text-[10px] text-emerald-600 block font-bold uppercase">Sent</span>
                      <span className="text-sm font-black text-emerald-700">{easJobProgress.successful_count ?? 0}</span>
                    </div>
                    <div className="p-2 rounded-xl bg-white border border-rose-200">
                      <span className="text-[10px] text-rose-600 block font-bold uppercase">Failed</span>
                      <span className="text-sm font-black text-rose-700">{easJobProgress.failed_count ?? 0}</span>
                    </div>
                    <div className="p-2 rounded-xl bg-white border border-amber-200">
                      <span className="text-[10px] text-amber-600 block font-bold uppercase">Skipped</span>
                      <span className="text-sm font-black text-amber-700">{easJobProgress.skipped_count ?? 0}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <span className="text-[11px] text-slate-500">
                    You can minimize this window — sending continues on the server.
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleCancelEasJob}
                      disabled={isCancellingEasJob}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isCancellingEasJob ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Cancelling...</span>
                        </>
                      ) : (
                        <>
                          <X className="w-3.5 h-3.5" />
                          <span>Cancel Dispatch</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEasyAdServerMinimized(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 transition-colors cursor-pointer"
                    >
                      <Minimize2 className="w-3.5 h-3.5" />
                      <span>Minimize to Background</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : easyAdServerResult ? (
              <div className="space-y-4 animate-in fade-in">
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">Dispatch Summary:</span>
                    <span className={`text-xs font-extrabold px-2.5 py-0.5 rounded-full border ${easyAdServerResult.status === 'CANCELLED'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : easyAdServerResult.failed_count === 0
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                      }`}>
                      {easyAdServerResult.status === 'CANCELLED'
                        ? 'Cancelled'
                        : easyAdServerResult.failed_count === 0
                          ? 'All Dispatched'
                          : 'Completed with Errors'}
                    </span>
                  </div>

                  {/* Stat Counters */}
                  <div className="grid grid-cols-4 gap-2 pt-1 text-center">
                    <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                      <span className="text-[10px] text-slate-400 block font-bold uppercase">Requested</span>
                      <span className="text-base font-black text-slate-800">{easyAdServerResult.total_requested}</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-emerald-50/80 border border-emerald-200">
                      <span className="text-[10px] text-emerald-600 block font-bold uppercase">Success</span>
                      <span className="text-base font-black text-emerald-700">{easyAdServerResult.successful_count}</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-rose-50/80 border border-rose-200">
                      <span className="text-[10px] text-rose-600 block font-bold uppercase">Failed</span>
                      <span className="text-base font-black text-rose-700">{easyAdServerResult.failed_count}</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-amber-50/80 border border-amber-200">
                      <span className="text-[10px] text-amber-600 block font-bold uppercase">Skipped</span>
                      <span className="text-base font-black text-amber-700">{easyAdServerResult.skipped_count || 0}</span>
                    </div>
                  </div>
                </div>

                {/* Detailed Results List */}
                {easyAdServerResult.results && easyAdServerResult.results.length > 0 && (
                  <div className="space-y-2">
                    <span className="text-[11px] font-bold text-slate-600 block">
                      Lead Dispatch Details{easyAdServerResult.results.length > 200 ? ` (showing first 200 of ${easyAdServerResult.results.length})` : ''}:
                    </span>
                    <div className="max-h-48 overflow-y-auto space-y-1.5 border border-slate-200 rounded-2xl p-2 bg-slate-50/50 divide-y divide-slate-100">
                      {easyAdServerResult.results.slice(0, 200).map((r: any, idx: number) => (
                        <div key={idx} className="pt-1.5 first:pt-0 flex items-center justify-between text-xs gap-2">
                          <div className="min-w-0">
                            <span className="font-bold text-slate-800 block truncate">{r.name || `Lead #${r.lead_id}`}</span>
                            {r.error && (
                              <span className="text-[11px] text-rose-600 block truncate">{r.error}</span>
                            )}
                            {r.message && !r.error && (
                              <span className="text-[11px] text-slate-500 block truncate">{r.message}</span>
                            )}
                          </div>
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold shrink-0 border ${r.status === 'SUCCESS' || r.success
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : r.status === 'SKIPPED'
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}>
                            {r.action ? `${r.action.toUpperCase()}` : (r.status || (r.success ? 'SENT' : 'FAILED'))}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowEasyAdServerModal(false);
                      setEasyAdServerResult(null);
                      setSingleLeadTarget(null);
                    }}
                    className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-slate-800 hover:bg-slate-900 transition-colors cursor-pointer"
                  >
                    Done &amp; Close
                  </button>
                </div>
              </div>
            ) : (
              /* Before Sending Form */
              <div className="space-y-4">
                {/* Target lead preview (if single) or Option A / Option B Scope Picker */}
                {singleLeadTarget ? (
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700">Option A: Send Individual Lead</span>
                      <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                        Single Lead
                      </span>
                    </div>
                    <div className="p-3 bg-white rounded-xl border border-slate-200 text-xs space-y-1">
                      <div className="font-bold text-slate-900 text-sm">
                        {singleLeadTarget.name || singleLeadTarget.business_name || 'Business Lead'}
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-500 text-[11px]">
                        <span>📞 {singleLeadTarget.phone || 'No Phone'}</span>
                        <span>✉️ {singleLeadTarget.email || 'No Email'}</span>
                        <span>📍 {singleLeadTarget.city || singleLeadTarget.area || '—'}</span>
                      </div>
                      {singleLeadTarget.easyadserver_sent && (
                        <div className="mt-2 text-[11px] text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-2.5 py-1">
                          ℹ️ This lead was previously marked sent. Re-sending will dispatch it directly to EasyAdServer even if deleted there.
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <span className="text-xs font-bold text-slate-700 block">Select Sending Option:</span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {/* Option A: Selected Leads */}
                      <button
                        type="button"
                        onClick={() => setEasyAdServerMode('selected')}
                        className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${easyAdServerMode === 'selected'
                          ? 'bg-emerald-50/80 border-emerald-300 ring-2 ring-emerald-500/20'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                          }`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-bold text-slate-900">Option A: Selected Leads</span>
                          <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                            {selectedIds.size} Selected
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {selectedIds.size > 0
                            ? `Dispatch only the ${selectedIds.size} lead(s) currently checked in the table.`
                            : 'No leads selected. Check checkboxes in table to select.'}
                        </p>
                      </button>

                      {/* Option B: Send All Leads */}
                      {(() => {
                        const easAllCount = skipAlreadySent
                          ? (easyAdServerStatus?.total_unsent_leads ?? summaryData?.eas_pending ?? total)
                          : (easyAdServerStatus?.total_leads ?? summaryData?.total ?? total);
                        const easSentCount = easyAdServerStatus?.total_sent_leads ?? summaryData?.eas_sent ?? 0;
                        return (
                          <button
                            type="button"
                            onClick={() => setEasyAdServerMode('all')}
                            className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${easyAdServerMode === 'all'
                              ? 'bg-emerald-50/80 border-emerald-300 ring-2 ring-emerald-500/20'
                              : 'bg-white border-slate-200 hover:bg-slate-50'
                              }`}
                          >
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-xs font-bold text-slate-900">Option B: Send All Leads</span>
                              <span className="px-2 py-0.5 rounded-md bg-teal-100 text-teal-800 text-[10px] font-extrabold">
                                {isEasyAdServerStatusFetching && !easyAdServerStatus ? 'Loading...' : `All (${easAllCount})`}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500">
                              {skipAlreadySent
                                ? `Dispatch ${easAllCount} remaining unsent lead(s) for ${activeUserEmail}${easSentCount > 0 ? ` (${easSentCount} already sent skipped)` : ''}.`
                                : `Dispatch all ${easAllCount} available leads belonging to your account (${activeUserEmail}).`}
                            </p>
                          </button>
                        );
                      })()}
                    </div>
                  </div>
                )}

                {/* API Specs Information */}
                <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-medium">Target API Endpoint:</span>
                    <span className="font-mono text-[11px] text-slate-800 font-semibold truncate max-w-[260px]">
                      https://easyadserver.com/api/lead_finder.php
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-medium">Authorized User Account:</span>
                    <span className="font-bold text-teal-700">{activeUserEmail}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-medium">Data Mapping:</span>
                    <span className="font-semibold text-slate-700">Dynamic JSON payload (name, mobile, address, etc.)</span>
                  </div>
                </div>

                {/* Prevent Duplicate Submissions Checkbox (only for bulk/selected) */}
                {!singleLeadTarget && (
                  <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <input
                      type="checkbox"
                      id="skipAlreadySentCheck"
                      checked={skipAlreadySent}
                      onChange={(e) => setSkipAlreadySent(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                    />
                    <label htmlFor="skipAlreadySentCheck" className="text-xs text-slate-700 cursor-pointer select-none">
                      <strong className="font-semibold">Prevent duplicate submissions:</strong> Skip leads that were already successfully dispatched to EasyAdServer.
                    </label>
                  </div>
                )}

                {/* Footer Buttons */}
                <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      setShowEasyAdServerModal(false);
                      setSingleLeadTarget(null);
                    }}
                    disabled={isSendingToEasyAdServer}
                    className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmSendToEasyAdServer}
                    disabled={
                      isSendingToEasyAdServer ||
                      (easyAdServerStatus && !easyAdServerStatus.has_token) ||
                      (!singleLeadTarget && easyAdServerMode === 'selected' && selectedIds.size === 0)
                    }
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 transition-all shadow-xs cursor-pointer active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSendingToEasyAdServer ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Sending to EasyAdServer...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        <span>{singleLeadTarget?.easyadserver_sent ? 'Re-send to EasyAdServer' : 'Confirm & Send to EasyAdServer'}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Minimized Floating EasyAdServer Background Progress Bar */}
      {isEasyAdServerMinimized && (showEasyAdServerModal || activeEasJobId || easJobProgress) && (
        <div className="fixed bottom-5 right-5 z-50 w-80 bg-white rounded-2xl border border-slate-200 shadow-2xl p-3.5 space-y-2.5 animate-in slide-in-from-bottom-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-500 text-white flex items-center justify-center shrink-0">
                {activeEasJobId ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 truncate">
                  {activeEasJobId
                    ? 'Sending to EasyAdServer...'
                    : easyAdServerResult
                      ? 'EasyAdServer Dispatch Done'
                      : 'Send to EasyAdServer'}
                </p>
                <p className="text-[11px] text-slate-500 truncate">
                  {activeEasJobId && easJobProgress
                    ? `${easJobProgress.processed_count || 0} / ${easJobProgress.total_to_send ?? easJobProgress.total_requested ?? 0} processed (${easJobProgress.successful_count || 0} sent)`
                    : easyAdServerResult
                      ? `${easyAdServerResult.successful_count || 0} sent, ${easyAdServerResult.failed_count || 0} failed`
                      : 'Ready to dispatch'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {activeEasJobId && (
                <button
                  type="button"
                  onClick={handleCancelEasJob}
                  disabled={isCancellingEasJob}
                  title="Cancel background dispatch"
                  className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isCancellingEasJob ? 'Stopping...' : 'Cancel'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setIsEasyAdServerMinimized(false);
                  setShowEasyAdServerModal(true);
                }}
                title="Maximize"
                aria-label="Maximize EasyAdServer modal"
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsEasyAdServerMinimized(false);
                  setShowEasyAdServerModal(false);
                  if (!activeEasJobId) {
                    setEasyAdServerResult(null);
                    setEasJobProgress(null);
                    setSingleLeadTarget(null);
                  }
                }}
                title={activeEasJobId ? 'Hide widget (job continues in background)' : 'Close'}
                aria-label="Close minimized EasyAdServer widget"
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          {activeEasJobId && easJobProgress && (
            <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-300"
                style={{
                  width: `${easJobProgress.total_to_send > 0
                    ? Math.min(100, Math.round(((easJobProgress.processed_count || 0) / easJobProgress.total_to_send) * 100))
                    : 0}%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {activeSession && (
        <SearchSessionBanner
          session={activeSession}
          onClear={handleClearSession}
        />
      )}

      {/* Add Lead Modal Dialog */}
      {isAddLeadOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-lg font-bold text-slate-900">Add New Lead</h3>
              <button
                onClick={() => setIsAddLeadOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <label className="text-xs font-semibold text-slate-600 uppercase">Business Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Royale Realtors India"
                  value={newLeadForm.name}
                  onChange={(e) => setNewLeadForm({ ...newLeadForm, name: e.target.value })}
                  className="w-full mt-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-600 uppercase">Phone</label>
                  <input
                    type="text"
                    placeholder="e.g. 098183 12077"
                    value={newLeadForm.phone}
                    onChange={(e) => setNewLeadForm({ ...newLeadForm, phone: e.target.value })}
                    className="w-full mt-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600 uppercase">Email</label>
                  <input
                    type="email"
                    placeholder="e.g. info@royalerealtorsindia.com"
                    value={newLeadForm.email}
                    onChange={(e) => setNewLeadForm({ ...newLeadForm, email: e.target.value })}
                    className="w-full mt-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-600 uppercase">Website</label>
                <input
                  type="text"
                  placeholder="e.g. royalerealtorsindia.com"
                  value={newLeadForm.website}
                  onChange={(e) => setNewLeadForm({ ...newLeadForm, website: e.target.value })}
                  className="w-full mt-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-600 uppercase">Category</label>
                  <input
                    type="text"
                    placeholder="Real Estate"
                    value={newLeadForm.category}
                    onChange={(e) => setNewLeadForm({ ...newLeadForm, category: e.target.value })}
                    className="w-full mt-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600 uppercase">City</label>
                  <input
                    type="text"
                    placeholder="South Delhi"
                    value={newLeadForm.city}
                    onChange={(e) => setNewLeadForm({ ...newLeadForm, city: e.target.value })}
                    className="w-full mt-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600 uppercase">State</label>
                  <input
                    type="text"
                    placeholder="Delhi"
                    value={newLeadForm.state}
                    onChange={(e) => setNewLeadForm({ ...newLeadForm, state: e.target.value })}
                    className="w-full mt-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
              <button
                onClick={() => setIsAddLeadOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                disabled={!newLeadForm.name.trim() || createLeadMutation.isPending}
                onClick={() => createLeadMutation.mutate(newLeadForm)}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
              >
                {createLeadMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                Save Lead
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Minimized Floating EasyAdServer Background Progress Bar */}
      {isEasyAdServerMinimized && (showEasyAdServerModal || activeEasJobId || easJobProgress) && (
        <div className="fixed bottom-5 right-5 z-50 w-80 bg-white rounded-2xl border border-slate-200 shadow-2xl p-3.5 space-y-2.5 animate-in slide-in-from-bottom-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-500 text-white flex items-center justify-center shrink-0">
                {activeEasJobId ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 truncate">
                  {activeEasJobId
                    ? 'Sending to EasyAdServer...'
                    : easyAdServerResult
                      ? 'EasyAdServer Dispatch Done'
                      : 'Send to EasyAdServer'}
                </p>
                <p className="text-[11px] text-slate-500 truncate">
                  {activeEasJobId && easJobProgress
                    ? `${easJobProgress.processed_count || 0} / ${easJobProgress.total_to_send ?? easJobProgress.total_requested ?? 0} processed (${easJobProgress.successful_count || 0} sent)`
                    : easyAdServerResult
                      ? `${easyAdServerResult.successful_count || 0} sent, ${easyAdServerResult.failed_count || 0} failed`
                      : 'Ready to dispatch'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {activeEasJobId && (
                <button
                  type="button"
                  onClick={handleCancelEasJob}
                  disabled={isCancellingEasJob}
                  title="Cancel background dispatch"
                  className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isCancellingEasJob ? 'Stopping...' : 'Cancel'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setIsEasyAdServerMinimized(false);
                  setShowEasyAdServerModal(true);
                }}
                title="Maximize"
                aria-label="Maximize EasyAdServer modal"
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsEasyAdServerMinimized(false);
                  setShowEasyAdServerModal(false);
                  if (!activeEasJobId) {
                    setEasyAdServerResult(null);
                    setEasJobProgress(null);
                    setSingleLeadTarget(null);
                  }
                }}
                title={activeEasJobId ? 'Hide widget (job continues in background)' : 'Close'}
                aria-label="Close minimized EasyAdServer widget"
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          {activeEasJobId && easJobProgress && (
            <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-300"
                style={{
                  width: `${easJobProgress.total_to_send > 0
                    ? Math.min(100, Math.round(((easJobProgress.processed_count || 0) / easJobProgress.total_to_send) * 100))
                    : 0}%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* TOP HEADER */}
      <PageHeader
        breadcrumbs={[
          { label: 'Leads Management', href: '#' },
          { label: 'Leads' },
        ]}
        title={
          <span className="inline-flex items-center gap-3 flex-wrap">
            <span>Leads</span>

            {/* Leads by User Button (Admin Only) */}
            {isAdmin && (
              <div className="relative text-xs font-normal tracking-normal" ref={userDropdownRef}>
                <div className="inline-flex items-center">
                  <button
                    type="button"
                    onClick={() => setIsUserDropdownOpen(!isUserDropdownOpen)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition-all cursor-pointer ${filterAssignedTo
                      ? 'bg-indigo-50 border-indigo-200 text-indigo-700 ring-2 ring-indigo-500/15'
                      : 'bg-slate-50/80 hover:bg-slate-100 border-slate-200/80 text-slate-700'
                      }`}
                    title="Filter leads by user (Admin only)"
                  >
                    <Users className="w-3.5 h-3.5 text-indigo-600" />
                    <span>
                      {filterAssignedTo ? `Leads: ${selectedUserDisplayName}` : 'Leads by User'}
                    </span>
                    <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${isUserDropdownOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {filterAssignedTo && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setFilterAssignedTo('');
                        setPage(0);
                      }}
                      className="ml-1 p-1 hover:bg-slate-100 text-slate-400 hover:text-slate-600 rounded-full transition-colors cursor-pointer"
                      title="Clear user filter"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {isUserDropdownOpen && (
                  <div className="absolute left-0 top-full mt-1.5 w-72 bg-white border border-slate-200 rounded-2xl shadow-xl z-50 p-2 animate-in fade-in zoom-in-95">
                    <div className="px-2 py-1.5 border-b border-slate-100 flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Filter by User</span>
                      {filterAssignedTo && (
                        <button
                          type="button"
                          onClick={() => {
                            setFilterAssignedTo('');
                            setPage(0);
                            setIsUserDropdownOpen(false);
                          }}
                          className="text-[10px] text-indigo-600 hover:text-indigo-800 font-bold cursor-pointer"
                        >
                          Show All
                        </button>
                      )}
                    </div>

                    <div className="p-1.5">
                      <input
                        type="text"
                        value={userSearchTerm}
                        onChange={(e) => setUserSearchTerm(e.target.value)}
                        placeholder="Search user..."
                        className="w-full text-xs px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:bg-white focus:border-indigo-400"
                        onClick={(e) => e.stopPropagation()}
                      />
                    </div>

                    <div className="max-h-60 overflow-y-auto space-y-0.5 mt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setFilterAssignedTo('');
                          setPage(0);
                          setIsUserDropdownOpen(false);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between cursor-pointer transition-colors ${!filterAssignedTo ? 'bg-indigo-50 text-indigo-700' : 'hover:bg-slate-50 text-slate-700'
                          }`}
                      >
                        <div className="flex items-center gap-2">
                          <Users className="w-3.5 h-3.5 text-slate-400" />
                          <span>All Users (All Leads)</span>
                        </div>
                        {!filterAssignedTo && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                      </button>

                      {(Array.isArray(filteredUsersList) ? filteredUsersList : []).map((u) => {
                        const isSelected =
                          Boolean(filterAssignedTo) &&
                          (String(filterAssignedTo).toLowerCase() === String(u?.email || '').toLowerCase() ||
                            filterAssignedTo === u?.id);
                        return (
                          <button
                            key={u?.id || u?.email || Math.random().toString()}
                            type="button"
                            onClick={() => {
                              setFilterAssignedTo(u?.email || u?.id || '');
                              setPage(0);
                              setIsUserDropdownOpen(false);
                            }}
                            className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between cursor-pointer transition-colors ${isSelected ? 'bg-indigo-50 text-indigo-700' : 'hover:bg-slate-50 text-slate-700'
                              }`}
                          >
                            <div className="truncate pr-2">
                              <div className="font-bold truncate text-slate-800">{u?.full_name || u?.email}</div>
                              <div className="text-[10px] text-slate-400 truncate">{u?.email}</div>
                            </div>
                            {isSelected && <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </span>
        }
        description="Manage and analyze your business leads with AI-powered insights."
        action={
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
            {/* Send to EasyAdServer Button */}
            {isEasyAdServerEnabled && (
              <button
                type="button"
                onClick={() => handleSendToEasyAdServer()}
                className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-full text-xs font-semibold transition-all shadow-sm shadow-emerald-600/20 cursor-pointer active:scale-[0.98]"
                title="Send leads to EasyAdServer"
              >
                <Send className="w-3.5 h-3.5 text-white" />
                <span>Send to EasyAdServer</span>
                {selectedIds.size > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-white/25 text-white font-bold ml-0.5">
                    {selectedIds.size}
                  </span>
                )}
              </button>
            )}





            {/* Bulk AI Analysis Button */}
            {activeBulkQueue ? (
              <button
                onClick={() => {
                  setBulkQueueId(activeBulkQueue.id);
                  setBulkQueueName(activeBulkQueue.name || 'Bulk AI Website Analysis');
                  setBulkMinimized(false);
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200/80 rounded-full text-xs font-semibold transition-all cursor-pointer"
                title="Click to view live bulk analysis monitor"
              >
                <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin" />
                <span>
                  Analyzing Bulk ({activeBulkQueue.completed_jobs || 0}/{activeBulkQueue.total_jobs || 0})
                </span>
              </button>
            ) : (
              <button
                onClick={openBulkModal}
                disabled={permissionsQuota ? !permissionsQuota.can_bulk_analyze : false}
                title={
                  permissionsQuota && !permissionsQuota.can_bulk_analyze
                    ? 'Bulk AI analysis disabled (insufficient role or daily quota exhausted)'
                    : 'Run Bulk AI Website Analysis'
                }
                className={`hidden md:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold transition-all border ${permissionsQuota && !permissionsQuota.can_bulk_analyze
                  ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                  : 'bg-blue-50 text-blue-600 hover:bg-blue-100/80 border-blue-100/80 cursor-pointer'
                  }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                Bulk AI Analyze
              </button>
            )}

            {/* Search Campaign Button */}
            <button
              onClick={() => setSessionsModalOpen(true)}
              className={`px-3.5 py-2 rounded-full text-xs font-semibold border transition-all flex items-center justify-center gap-2 cursor-pointer ${activeSession
                ? 'bg-blue-50 text-blue-700 border-blue-200 ring-2 ring-blue-500/15'
                : 'bg-slate-50/80 text-slate-700 hover:text-slate-900 border-slate-200/80 hover:bg-slate-100'
                }`}
              title="Browse search campaigns"
            >
              <History className="w-3.5 h-3.5 text-blue-600" />
              <span>Search Campaign</span>
              {activeSession && (
                <span className="w-2 h-2 rounded-full bg-blue-600" />
              )}
            </button>

            <div className="relative group">
              <button
                className="w-9 h-9 bg-slate-50/80 border border-slate-200/80 hover:bg-slate-100 rounded-full text-slate-600 hover:text-slate-900 transition-all flex items-center justify-center cursor-pointer"
                title="More Actions"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
              <div className="absolute right-0 top-full mt-1.5 w-48 bg-white border border-slate-200 rounded-xl shadow-lg p-1 hidden group-hover:block z-30">
                <button
                  onClick={() => detectDuplicatesMutation.mutate()}
                  disabled={detectDuplicatesMutation.isPending || (permissionsQuota ? !permissionsQuota.can_edit_lifecycle : false)}
                  className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Copy className="w-3.5 h-3.5 text-amber-500" /> {detectDuplicatesMutation.isPending ? 'Scanning...' : 'Scan Duplicates'}
                </button>
                <button
                  onClick={() => setExportModalOpen(true)}
                  disabled={permissionsQuota ? !permissionsQuota.can_bulk_export : false}
                  className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-blue-500" /> Export Mapping...
                </button>
                <button
                  onClick={() => handleExport('csv')}
                  disabled={permissionsQuota ? !permissionsQuota.can_bulk_export : false}
                  className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 text-slate-400" /> Export CSV
                </button>
                <button
                  onClick={() => handleExport('excel')}
                  disabled={permissionsQuota ? !permissionsQuota.can_bulk_export : false}
                  className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-slate-400" /> Export Excel
              </button>
            </div>
          </div>
        </div>
        }
      />

              {/* DASHBOARD SUMMARY CARDS */}
              <section aria-label="Leads summary" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                {[
                  {
                    key: 'total',
                    label: 'Total Leads',
                    value: summaryData?.total ?? total,
                    desc: 'All business records matching current filters',
                    active: lifecycleStatus === 'all' && duplicateFilter === 'all' && easStatusFilter === 'all',
                    accent: 'border-slate-200 bg-white text-slate-900',
                    activeRing: 'ring-2 ring-blue-500/25 border-blue-400 bg-blue-50/30',
                    dot: 'bg-blue-600',
                    onClick: () => {
                      setLifecycleStatus('all');
                      setDuplicateFilter('all');
                      setEasStatusFilter('all');
                      setPage(0);
                    },
                  },
                  {
                    key: 'discovered',
                    label: 'Discovered',
                    value: summaryData?.discovered ?? 0,
                    desc: 'Newly collected records awaiting review',
                    active: lifecycleStatus === 'discovered',
                    accent: 'border-slate-200 bg-white text-slate-800',
                    activeRing: 'ring-2 ring-slate-500/25 border-slate-400 bg-slate-50',
                    dot: 'bg-slate-400',
                    onClick: () => {
                      setDuplicateFilter('all');
                      setLifecycleStatus(lifecycleStatus === 'discovered' ? 'all' : 'discovered');
                      setPage(0);
                    },
                  },
                  {
                    key: 'excluded',
                    label: 'Excluded',
                    value: summaryData?.excluded ?? 0,
                    desc: 'Marked out of scope or do-not-contact',
                    active: lifecycleStatus === 'excluded',
                    accent: 'border-slate-200 bg-white text-rose-800',
                    activeRing: 'ring-2 ring-rose-500/25 border-rose-400 bg-rose-50/40',
                    dot: 'bg-rose-500',
                    onClick: () => {
                      setDuplicateFilter('all');
                      setLifecycleStatus(lifecycleStatus === 'excluded' ? 'all' : 'excluded');
                      setPage(0);
                    },
                  },
                  {
                    key: 'duplicates',
                    label: 'Duplicates',
                    value: summaryData?.duplicates ?? 0,
                    desc: 'Flagged matching phone, email, or place ID',
                    active: duplicateFilter === 'duplicates',
                    accent: 'border-slate-200 bg-white text-amber-800',
                    activeRing: 'ring-2 ring-amber-500/25 border-amber-400 bg-amber-50/40',
                    dot: 'bg-amber-500',
                    onClick: () => {
                      setLifecycleStatus('all');
                      setEasStatusFilter('all');
                      setDuplicateFilter(duplicateFilter === 'duplicates' ? 'all' : 'duplicates');
                      setPage(0);
                    },
                  },
                  {
                    key: 'eas_sent',
                    label: 'Sent to EAS',
                    value: summaryData?.eas_sent ?? 0,
                    desc: `Successfully delivered to EasyAdServer (${summaryData?.eas_pending ?? 0} pending, ${summaryData?.eas_failed ?? 0} failed)`,
                    active: easStatusFilter === 'sent',
                    accent: 'border-slate-200 bg-white text-teal-800',
                    activeRing: 'ring-2 ring-teal-500/25 border-teal-400 bg-teal-50/40',
                    dot: 'bg-teal-500',
                    onClick: () => {
                      setLifecycleStatus('all');
                      setDuplicateFilter('all');
                      setEasStatusFilter(easStatusFilter === 'sent' ? 'all' : 'sent');
                      setPage(0);
                    },
                  },
                ].map((card) => (
                  <button
                    key={card.key}
                    type="button"
                    onClick={card.onClick}
                    title={card.desc}
                    className={`text-left rounded-xl border px-3.5 py-2.5 transition-all cursor-pointer shadow-2xs hover:shadow-xs ${card.active ? card.activeRing : `${card.accent} hover:border-slate-300`
                      }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[11px] font-semibold text-slate-500 truncate">{card.label}</span>
                      <span className={`w-2 h-2 rounded-full shrink-0 ${card.dot}`} />
                    </div>
                    <div className="mt-1 text-lg font-bold tracking-tight tabular-nums">
                      {isSummaryLoading ? '—' : Number(card.value || 0).toLocaleString()}
                    </div>
                  </button>
                ))}
              </section>

              {/* REDESIGNED SMART SEARCH & ADVANCED FILTER BAR */}
              <LeadsFilterBar
                searchQuery={searchQuery}
                onSearchChange={(val) => {
                  setSearchQuery(val);
                  setPage(0);
                }}
                datePreset={datePreset}
                dateFrom={dateFrom}
                dateTo={dateTo}
                onDateChange={(preset, from, to) => {
                  setDatePreset(preset);
                  setDateFrom(from);
                  setDateTo(to);
                  setPage(0);
                }}
                leadSource={filterIsAutoLead}
                onLeadSourceChange={(src) => {
                  setFilterIsAutoLead(src);
                  setPage(0);
                }}
                lifecycleStatus={lifecycleStatus}
                onLifecycleStatusChange={(val) => {
                  setLifecycleStatus(val);
                  setPage(0);
                }}
                duplicateFilter={duplicateFilter}
                onDuplicateFilterChange={(val) => {
                  setDuplicateFilter(val);
                  setPage(0);
                }}
                location={filterLocation}
                onLocationChange={(val) => {
                  setFilterLocation(val);
                  setPage(0);
                }}
                category={filterCategory}
                onCategoryChange={(val) => {
                  setFilterCategory(val);
                  setPage(0);
                }}
                hasWebsite={hasWebsite}
                onHasWebsiteChange={(val) => {
                  setHasWebsite(val);
                  setPage(0);
                }}
                hasPhone={hasPhone}
                onHasPhoneChange={(val) => {
                  setHasPhone(val);
                  setPage(0);
                }}
                assignedTo={currentAssignedFilterValue}
                onAssignedToChange={(val) => {
                  setFilterAssignedTo(val);
                  setPage(0);
                }}
                isAdmin={isAdmin}
                usersList={allUsersList}
                filterOptions={filterOptionsData}
                sortBy={sortBy}
                sortOrder={sortOrder}
                onSortByChange={(val) => {
                  setSortBy(val);
                  setPage(0);
                }}
                onSortOrderToggle={() => {
                  setSortOrder((prev) => (prev === -1 ? 1 : -1));
                  setPage(0);
                }}
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                totalLeads={total}
                isLoading={isFiltering}
                onClearAll={clearAllFilters}
                activeSessionLabel={
                  activeSession
                    ? `${activeSession.keyword || 'Search'} (${activeSession.total_saved ?? activeSession.leads_count ?? 0})`
                    : undefined
                }
                onClearSession={handleClearSession}
              />

              {/* SELECTED ITEMS BANNER */}
              {selectedIds.size > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 bg-blue-50 border border-blue-200 rounded-2xl shadow-xs">
                  <div className="flex items-center gap-2 text-sm font-semibold text-blue-800">
                    <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" />
                    <span>{selectedIds.size} of {total} leads selected</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {isAdmin && (
                      <>
                        <button
                          type="button"
                          onClick={() => setIsAssignModalOpen(true)}
                          className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                        >
                          <UserPlus className="w-3.5 h-3.5" /> Assign to User
                        </button>

                        <button
                          type="button"
                          onClick={() => updateVisibilityMutation.mutate('visible')}
                          disabled={updateVisibilityMutation.isPending}
                          className="px-3 py-1.5 bg-white border border-emerald-300 hover:bg-emerald-50 text-emerald-700 rounded-lg text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                          title="Make selected leads visible to assigned users"
                        >
                          <Eye className="w-3.5 h-3.5 text-emerald-600" /> Make Visible
                        </button>

                        <button
                          type="button"
                          onClick={() => updateVisibilityMutation.mutate('hidden')}
                          disabled={updateVisibilityMutation.isPending}
                          className="px-3 py-1.5 bg-white border border-amber-300 hover:bg-amber-50 text-amber-700 rounded-lg text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                          title="Hide selected leads from assigned users"
                        >
                          <EyeOff className="w-3.5 h-3.5 text-amber-600" /> Hide Leads
                        </button>
                      </>
                    )}

                    {(!permissionsQuota || permissionsQuota.can_edit_lifecycle) && (
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="Bulk update lifecycle stage"
                          defaultValue=""
                          onChange={(e) => {
                            const val = e.target.value;
                            if (!val) return;
                            setBulkConfirmDialog({
                              type: 'lifecycle',
                              lifecycleStatus: val,
                              verifyNow: val === 'qualified' || val === 'enriched',
                            });
                            e.target.value = '';
                          }}
                          className="px-2.5 py-1.5 bg-white border border-indigo-200 text-indigo-700 rounded-lg text-xs font-bold cursor-pointer"
                        >
                          <option value="" disabled>Set Stage...</option>
                          <option value="discovered">Discovered</option>
                          <option value="enriched">Enriched</option>
                          <option value="qualified">Qualified</option>
                          <option value="contacted">Contacted</option>
                          <option value="excluded">Excluded</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => bulkLifecycleMutation.mutate({ lifecycle_status: 'enriched', verify_now: true })}
                          disabled={bulkLifecycleMutation.isPending}
                          className="px-2.5 py-1.5 bg-white border border-teal-200 hover:bg-teal-50 text-teal-700 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1"
                          title="Mark selected leads as verified today"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Verify
                        </button>
                      </div>
                    )}

                    <button
                      onClick={openBulkModal}
                      disabled={permissionsQuota ? !permissionsQuota.can_bulk_analyze : false}
                      title={permissionsQuota && !permissionsQuota.can_bulk_analyze ? 'Bulk AI analysis disabled (insufficient role or daily quota exhausted)' : 'Analyze selected leads'}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 ${permissionsQuota && !permissionsQuota.can_bulk_analyze
                        ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                        : 'bg-blue-600 hover:bg-blue-700 text-white cursor-pointer'
                        }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" /> Bulk AI Analyze
                    </button>
                    {(!permissionsQuota || permissionsQuota.can_bulk_export) && (
                      <button
                        type="button"
                        onClick={() => setExportModalOpen(true)}
                        className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" /> Export
                      </button>
                    )}
                    <button
                      disabled={permissionsQuota ? !permissionsQuota.can_bulk_delete : false}
                      onClick={() => setBulkConfirmDialog({ type: 'delete' })}
                      className="px-3 py-1.5 bg-white border border-red-200 hover:bg-red-50 text-red-600 rounded-lg text-xs font-bold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Trash2 className="w-3.5 h-3.5 inline mr-1" /> Delete
                    </button>
                    <button
                      onClick={() => setSelectedIds(new Set())}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}

              {/* Minimized Floating EasyAdServer Background Progress Bar */}
              {isEasyAdServerMinimized && (showEasyAdServerModal || activeEasJobId || easJobProgress) && (
                <div className="fixed bottom-5 right-5 z-50 w-80 bg-white rounded-2xl border border-slate-200 shadow-2xl p-3.5 space-y-2.5 animate-in slide-in-from-bottom-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-500 text-white flex items-center justify-center shrink-0">
                        {activeEasJobId ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {activeEasJobId
                            ? 'Sending to EasyAdServer...'
                            : easyAdServerResult
                              ? 'EasyAdServer Dispatch Done'
                              : 'Send to EasyAdServer'}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {activeEasJobId && easJobProgress
                            ? `${easJobProgress.processed_count || 0} / ${easJobProgress.total_to_send ?? easJobProgress.total_requested ?? 0} processed (${easJobProgress.successful_count || 0} sent)`
                            : easyAdServerResult
                              ? `${easyAdServerResult.successful_count || 0} sent, ${easyAdServerResult.failed_count || 0} failed`
                              : 'Ready to dispatch'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {activeEasJobId && (
                        <button
                          type="button"
                          onClick={handleCancelEasJob}
                          disabled={isCancellingEasJob}
                          title="Cancel background dispatch"
                          className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {isCancellingEasJob ? 'Stopping...' : 'Cancel'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setIsEasyAdServerMinimized(false);
                          setShowEasyAdServerModal(true);
                        }}
                        title="Maximize"
                        aria-label="Maximize EasyAdServer modal"
                        className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors cursor-pointer"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsEasyAdServerMinimized(false);
                          setShowEasyAdServerModal(false);
                          if (!activeEasJobId) {
                            setEasyAdServerResult(null);
                            setEasJobProgress(null);
                            setSingleLeadTarget(null);
                          }
                        }}
                        title={activeEasJobId ? 'Hide widget (job continues in background)' : 'Close'}
                        aria-label="Close minimized EasyAdServer widget"
                        className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {activeEasJobId && easJobProgress && (
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-300"
                        style={{
                          width: `${easJobProgress.total_to_send > 0
                            ? Math.min(100, Math.round(((easJobProgress.processed_count || 0) / easJobProgress.total_to_send) * 100))
                            : 0}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* MAIN TABLE */}
              {isLoading ? (
                <div className="flex flex-col items-center justify-center py-24 bg-white rounded-2xl border border-slate-200 shadow-2xs gap-3">
                  <div className="w-9 h-9 border-3 border-blue-500 border-t-transparent rounded-full animate-spin" />
                  <p className="text-sm font-medium text-slate-500">Loading your leads directory...</p>
                </div>
              ) : isError ? (
                <div className="flex flex-col items-center justify-center py-20 bg-white rounded-2xl border border-rose-200 shadow-2xs text-center px-4">
                  <AlertCircle className="w-11 h-11 text-rose-400 mb-3" />
                  <h3 className="text-base font-bold text-slate-800">Unable to load leads</h3>
                  <p className="text-sm text-slate-500 mt-1 max-w-sm">
                    Something went wrong while fetching filtered leads. Please try again.
                  </p>
                  <button
                    type="button"
                    onClick={() => refetchLeads()}
                    className="mt-4 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ) : leads.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 bg-white rounded-2xl border border-slate-200 shadow-2xs text-center px-4">
                  <Building2 className="w-12 h-12 text-slate-300 mb-3" />
                  <h3 className="text-base font-bold text-slate-800">No leads found</h3>
                  <p className="text-sm text-slate-400 mt-1 max-w-xs">Try adjusting your filters or keyword search, or click &ldquo;+ Add Lead&rdquo; to create one.</p>
                  {(searchQuery || datePreset !== 'all' || filterIsAutoLead !== 'all' || filterLocation.state || filterLocation.district || filterLocation.city || filterLocation.area || filterCategory || filterAssignedTo || activeSession) && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="mt-4 px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Clear All Filters
                    </button>
                  )}
                </div>
              ) : viewMode === 'list' ? (
                /* ENTERPRISE 7-COLUMN TABLE (DESKTOP/TABLET) + CARD LIST (MOBILE) */
                <>
                  {/* Desktop & Tablet Table (Zero unnecessary horizontal overflow) */}
                  <div className={`relative hidden md:block bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-visible transition-opacity duration-200 ${isFetching && isPlaceholderData ? 'opacity-60 pointer-events-none' : 'opacity-100'}`}>
                    {isFetching && isPlaceholderData && (
                      <div className="absolute top-3 right-3 z-20 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/95 border border-blue-200 shadow-md text-xs font-semibold text-blue-700">
                        <span className="w-3.5 h-3.5 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                        <span>Updating results...</span>
                      </div>
                    )}
                    <div tabIndex={0} role="region" aria-label="Leads directory table" className="w-full focus:outline-none">
                      <table className="w-full text-left border-separate border-spacing-0">
                        <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                          <tr>
                            <th className="px-3 py-3 w-10 text-center border-b border-slate-200 rounded-tl-2xl">
                              <input
                                type="checkbox"
                                checked={leads.length > 0 && selectedIds.size === leads.length}
                                onChange={toggleSelectAll}
                                aria-label="Select all leads on this page"
                                className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                              />
                            </th>
                            <th className="px-3 py-3 w-[22%] border-b border-slate-200">Business</th>
                            <th className="px-3 py-3 w-[21%] border-b border-slate-200">Contact</th>
                            <th className="px-3 py-3 w-[13%] border-b border-slate-200">Location</th>
                            <th className="px-3 py-3 w-[10%] border-b border-slate-200">Lead Status</th>
                            <th className="px-3 py-3 w-[13%] border-b border-slate-200">Data Quality</th>
                            <th className="px-3 py-3 w-[12%] border-b border-slate-200">AI Analysis</th>
                            <th className="px-3 py-3 w-[9%] text-right border-b border-slate-200 rounded-tr-2xl">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white">
                          {leads.map((lead: any, idx: number) => {
                            const displayName = lead.name || lead.business_name || 'Unnamed Business';
                            const initials = displayName
                              ? displayName
                                .split(' ')
                                .filter(Boolean)
                                .map((n: string) => n[0])
                                .join('')
                                .slice(0, 2)
                                .toUpperCase()
                              : 'L';

                            const palette = avatarPalettes[idx % avatarPalettes.length];
                            const analysisState = getLeadAnalysisDisplayState(lead, {
                              isTracked: analyzingLeadIds.has(lead._id),
                              isStarting: startingAnalysisId === lead._id,
                              ignoreTerminalBefore: analysisStartedAt[lead._id],
                            });
                            const isActivelyAnalyzing = analysisState.isActive;
                            const isDetailOpen = detailDrawerLead?._id === lead._id;
                            const displayCategory = getLeadCategoryDisplay(lead);

                            const hasName = Boolean(lead.name || lead.business_name);
                            const hasPhone = Boolean(lead.phone || lead.primary_phone);
                            const hasEmail = Boolean(lead.email || lead.primary_email);
                            const hasWebsite = Boolean(lead.website && String(lead.website).trim());
                            const hasLocation = Boolean(lead.address || lead.city || lead.state || lead.area);
                            const computedScore =
                              (hasName ? 15 : 0) +
                              (hasPhone ? 25 : 0) +
                              (hasEmail ? 25 : 0) +
                              (hasWebsite ? 20 : 0) +
                              (hasLocation ? 15 : 0);
                            const completenessPct =
                              typeof lead.completeness_score === 'number' ? lead.completeness_score : computedScore;

                            const missingFields: string[] = [];
                            if (!hasPhone) missingFields.push('Phone');
                            if (!hasEmail) missingFields.push('Email');
                            if (!hasWebsite) missingFields.push('Website');

                            const ls = String(lead.lifecycle_status || 'discovered').toLowerCase();
                            const isAutoLead = Boolean(
                              lead.is_auto_lead ||
                              lead.source === 'auto_leadfinder' ||
                              lead.requested_provider === 'Auto LeadFinder'
                            );
                            const stageMeta: Record<string, { style: string; desc: string }> = {
                              discovered: { style: 'bg-slate-100 text-slate-700 border-slate-200', desc: 'Newly collected business record. Not yet enriched or qualified.' },
                              enriched: { style: 'bg-sky-50 text-sky-700 border-sky-200', desc: 'Contact details or AI website insights have been added.' },
                              qualified: { style: 'bg-emerald-50 text-emerald-700 border-emerald-200', desc: 'Reviewed and ready for sales outreach.' },
                              contacted: { style: 'bg-indigo-50 text-indigo-700 border-indigo-200', desc: 'Outreach has been started with this business.' },
                              excluded: { style: 'bg-rose-50 text-rose-700 border-rose-200', desc: 'Marked out of scope, invalid, or do-not-contact.' },
                            };
                            const currentStage = stageMeta[ls] || stageMeta.discovered;

                            return (
                              <tr
                                key={lead._id}
                                onClick={() => setDetailDrawerLead(lead)}
                                className={`group transition-colors cursor-pointer ${isDetailOpen
                                  ? 'bg-blue-50/60'
                                  : selectedIds.has(lead._id)
                                    ? 'bg-blue-50/30'
                                    : 'hover:bg-slate-50/80'
                                  }`}
                              >
                                {/* Checkbox */}
                                <td className="px-3 py-3.5 text-center align-top" onClick={(e) => e.stopPropagation()}>
                                  <input
                                    type="checkbox"
                                    checked={selectedIds.has(lead._id)}
                                    onChange={() => toggleSelect(lead._id)}
                                    aria-label={`Select ${displayName}`}
                                    className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer mt-1"
                                  />
                                </td>

                                {/* 1. Business */}
                                <td className="px-3 py-3.5 align-top">
                                  <div className="flex items-start gap-2.5">
                                    <div className={`w-9 h-9 rounded-lg flex items-center justify-center font-bold text-xs border ${palette.bg} shrink-0 mt-0.5`}>
                                      {initials}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <div className="font-semibold text-slate-900 text-sm leading-snug group-hover:text-blue-700 transition-colors break-words flex items-center gap-1.5 flex-wrap">
                                        <span>{displayName}</span>
                                        {isAutoLead ? (
                                          <span
                                            title="Collected via Auto LeadFinder"
                                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-violet-50 border border-violet-200 text-violet-700 shrink-0"
                                          >
                                            <Sparkles className="w-2.5 h-2.5" /> Auto
                                          </span>
                                        ) : (
                                          <span
                                            title="Manually added or searched"
                                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 border border-teal-200 text-teal-700 shrink-0"
                                          >
                                            <UserPlus className="w-2.5 h-2.5" /> Manual
                                          </span>
                                        )}
                                      </div>
                                      <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                                        {displayCategory ? (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setFilterCategory(displayCategory);
                                              setPage(0);
                                            }}
                                            title={`Filter by category: ${displayCategory}`}
                                            className="text-xs font-medium text-slate-500 hover:text-blue-700 hover:underline cursor-pointer text-left"
                                          >
                                            {displayCategory}
                                          </button>
                                        ) : (
                                          <span className="text-xs text-amber-700 font-medium">Uncategorized</span>
                                        )}
                                        {lead.is_duplicate && (
                                          <span
                                            title={`Possible Duplicate (${lead.duplicate_reason || 'matched'})`}
                                            className="inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200"
                                          >
                                            Duplicate
                                          </span>
                                        )}
                                        {(() => {
                                          const easRaw = String(lead.easyadserver_status || '').toUpperCase();
                                          if (lead.easyadserver_sent && easRaw !== 'FAILED' && easRaw !== 'ERROR') {
                                            return (
                                              <span
                                                title={`Sent to EasyAdServer${lead.easyadserver_contact_id ? ` (Contact #${lead.easyadserver_contact_id})` : ''}`}
                                                className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200"
                                              >
                                                <Send className="w-2.5 h-2.5" /> EAS Sent
                                              </span>
                                            );
                                          }
                                          if (easRaw === 'FAILED' || easRaw === 'ERROR') {
                                            return (
                                              <span
                                                title={lead.easyadserver_error || 'EasyAdServer delivery failed'}
                                                className="inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200"
                                              >
                                                EAS Failed
                                              </span>
                                            );
                                          }
                                          if (isEasyAdServerEnabled) {
                                            return (
                                              <span
                                                title="Pending EasyAdServer delivery"
                                                className="inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200"
                                              >
                                                EAS Pending
                                              </span>
                                            );
                                          }
                                          return null;
                                        })()}
                                      </div>
                                    </div>
                                  </div>
                                </td>

                                {/* 2. Contact */}
                                <td className="px-3 py-3.5 align-top" onClick={(e) => e.stopPropagation()}>
                                  <div className="space-y-1 text-xs">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <Phone className={`w-3.5 h-3.5 shrink-0 ${hasPhone ? 'text-emerald-600' : 'text-slate-300'}`} />
                                      {hasPhone ? (
                                        <a href={`tel:${lead.phone}`} className="font-mono text-slate-800 hover:text-blue-600 truncate">
                                          {lead.phone}
                                        </a>
                                      ) : (
                                        <span className="text-slate-400">Phone Missing</span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <Mail className={`w-3.5 h-3.5 shrink-0 ${hasEmail ? 'text-emerald-600' : 'text-slate-300'}`} />
                                      {hasEmail ? (
                                        <a href={`mailto:${lead.email}`} className="text-slate-800 hover:text-blue-600 truncate" title={lead.email}>
                                          {lead.email}
                                        </a>
                                      ) : (
                                        <span className="text-slate-400">Email Missing</span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <Globe className={`w-3.5 h-3.5 shrink-0 ${hasWebsite ? 'text-blue-600' : 'text-slate-300'}`} />
                                      {hasWebsite ? (
                                        <a
                                          href={lead.website.startsWith('http') ? lead.website : `https://${lead.website}`}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="text-blue-600 hover:underline font-medium truncate max-w-[200px]"
                                          title={lead.website}
                                        >
                                          {lead.website.replace(/^https?:\/\/(www\.)?/, '').split('?')[0]}
                                        </a>
                                      ) : (
                                        <span className="text-slate-400">Website Missing</span>
                                      )}
                                    </div>
                                  </div>
                                </td>

                                {/* 3. Location */}
                                <td className="px-3 py-3.5 align-top">
                                  <div className="flex items-start gap-1.5 text-xs text-slate-700">
                                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                    <div className="leading-snug">
                                      <div className="font-medium text-slate-800">
                                        {lead.city || lead.state
                                          ? `${lead.city || ''}${lead.city && lead.state ? ', ' : ''}${lead.state || ''}`
                                          : 'Not specified'}
                                      </div>
                                      {lead.country && <div className="text-[11px] text-slate-500">{lead.country}</div>}
                                    </div>
                                  </div>
                                </td>

                                {/* 4. Lead Status */}
                                <td className="px-3 py-3.5 align-top">
                                  <span
                                    title={currentStage.desc}
                                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${currentStage.style}`}
                                  >
                                    {ls}
                                  </span>
                                </td>

                                {/* 5. Data Quality */}
                                <td
                                  className="px-3 py-3.5 align-top"
                                  title="Calculated from available fields: Business Name (15%), Phone (25%), Email (25%), Website (20%), Location (15%). Missing fields are normal and can be enriched."
                                >
                                  <div className="space-y-1">
                                    <div className="flex items-center justify-between text-xs">
                                      <span className="font-semibold text-slate-800 tabular-nums">{completenessPct}% Complete</span>
                                    </div>
                                    <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                                      <div
                                        className={`h-full rounded-full ${completenessPct >= 75 ? 'bg-emerald-500' : completenessPct >= 50 ? 'bg-blue-600' : 'bg-amber-400'}`}
                                        style={{ width: `${completenessPct}%` }}
                                      />
                                    </div>
                                    <div className="text-[11px] text-slate-500 leading-tight">
                                      {missingFields.length === 0
                                        ? 'All contact fields available'
                                        : `${missingFields.join(', ')} missing`}
                                    </div>
                                  </div>
                                </td>

                                {/* 6. AI Analysis */}
                                <td className="px-3 py-3.5 align-top" onClick={(e) => e.stopPropagation()}>
                                  <div className="space-y-1.5">
                                    {analysisState.status === 'not_eligible' ? (
                                      <span
                                        title={analysisState.reason || 'A website URL is required for AI analysis'}
                                        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400"
                                      >
                                        <span className="w-2 h-2 rounded-full bg-slate-300" />
                                        Not Available
                                      </span>
                                    ) : analysisState.status === 'not_analyzed' ? (
                                      <div className="space-y-1">
                                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
                                          <span className="w-2 h-2 rounded-full bg-amber-400" />
                                          Ready to Analyze
                                        </span>
                                        {(!permissionsQuota || permissionsQuota.can_bulk_analyze) && hasWebsite && (
                                          <button
                                            type="button"
                                            onClick={(e) => handleStartAnalysis(lead, e)}
                                            disabled={isActivelyAnalyzing}
                                            className="block px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[11px] font-semibold transition-colors cursor-pointer"
                                          >
                                            Analyze
                                          </button>
                                        )}
                                      </div>
                                    ) : analysisState.status === 'pending' || analysisState.status === 'queued' ? (
                                      <div className="space-y-1">
                                        <button
                                          type="button"
                                          onClick={(e) => handleOpenAnalysisDrawer(lead, false, e)}
                                          title="Queued for AI website analysis"
                                          className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 hover:underline cursor-pointer"
                                        >
                                          <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                                          Queued
                                        </button>
                                        <div className="text-[11px] text-slate-500">Waiting in queue</div>
                                      </div>
                                    ) : analysisState.isActive ? (
                                      <div className="space-y-1">
                                        <button
                                          type="button"
                                          onClick={(e) => handleOpenAnalysisDrawer(lead, false, e)}
                                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                                        >
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                          Analyzing ({analysisState.progress}%)
                                        </button>
                                        <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                                          <div className="h-full bg-blue-600 rounded-full transition-all" style={{ width: `${analysisState.progress}%` }} />
                                        </div>
                                      </div>
                                    ) : analysisState.status === 'completed' ? (
                                      <div className="space-y-0.5">
                                        <button
                                          type="button"
                                          onClick={(e) => handleOpenAnalysisDrawer(lead, false, e)}
                                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                                        >
                                          <span className="w-2 h-2 rounded-full bg-emerald-500" />
                                          Completed
                                        </button>
                                        {lead.next_action && (
                                          <div className="text-[11px] text-slate-500 truncate max-w-[150px]" title={lead.next_action}>
                                            {lead.next_action}
                                          </div>
                                        )}
                                      </div>
                                    ) : (
                                      <div className="space-y-1">
                                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600">
                                          <span className="w-2 h-2 rounded-full bg-rose-500" />
                                          Failed
                                        </span>
                                        {hasWebsite && (
                                          <button
                                            type="button"
                                            onClick={(e) => handleStartAnalysis(lead, e)}
                                            className="block px-2 py-0.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-semibold cursor-pointer"
                                          >
                                            Retry
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </td>

                                {/* 7. Actions */}
                                <td className="px-3 py-3.5 align-top text-right relative" onClick={(e) => e.stopPropagation()}>
                                  <div className="inline-flex items-center justify-end gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenLeadDetail(lead._id)}
                                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                                    >
                                      View Details
                                    </button>
                                    <div className="relative">
                                      <button
                                        type="button"
                                        aria-label="More actions"
                                        aria-expanded={openRowMenuId === lead._id}
                                        onClick={() => setOpenRowMenuId(openRowMenuId === lead._id ? null : lead._id)}
                                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                                      >
                                        <MoreHorizontal className="w-4 h-4" />
                                      </button>
                                      {openRowMenuId === lead._id && (
                                        <div className="absolute right-0 top-full mt-1 w-44 bg-white border border-slate-200 rounded-xl shadow-lg p-1 z-30 text-left">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setOpenRowMenuId(null);
                                              setDetailDrawerLead(lead);
                                            }}
                                            className="w-full text-left px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-lg cursor-pointer"
                                          >
                                            Quick Summary Drawer
                                          </button>
                                          {hasWebsite && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setOpenRowMenuId(null);
                                                handleOpenAnalysisDrawer(lead, false);
                                              }}
                                              className="w-full text-left px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-lg cursor-pointer"
                                            >
                                              AI Analysis Report
                                            </button>
                                          )}
                                          {isEasyAdServerEnabled && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setOpenRowMenuId(null);
                                                handleSendToEasyAdServer(lead);
                                              }}
                                              className="w-full text-left px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 rounded-lg cursor-pointer"
                                            >
                                              Send to EasyAdServer
                                            </button>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Mobile Business Lead Card Layout */}
                  <div className="md:hidden space-y-3">
                    {leads.map((lead: any) => {
                      const displayName = lead.name || lead.business_name || 'Unnamed Business';
                      const displayCategory = getLeadCategoryDisplay(lead);
                      const ls = String(lead.lifecycle_status || 'discovered').toLowerCase();
                      const hasPhone = Boolean(lead.phone || lead.primary_phone);
                      const hasEmail = Boolean(lead.email || lead.primary_email);
                      const hasWebsite = Boolean(lead.website && String(lead.website).trim());
                      const completenessPct = typeof lead.completeness_score === 'number' ? lead.completeness_score : 0;
                      const analysisState = getLeadAnalysisDisplayState(lead, {
                        isTracked: analyzingLeadIds.has(lead._id),
                        isStarting: startingAnalysisId === lead._id,
                        ignoreTerminalBefore: analysisStartedAt[lead._id],
                      });

                      return (
                        <div
                          key={lead._id}
                          onClick={() => setDetailDrawerLead(lead)}
                          className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 shadow-2xs active:bg-slate-50 cursor-pointer"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={selectedIds.has(lead._id)}
                                onClick={(e) => e.stopPropagation()}
                                onChange={() => toggleSelect(lead._id)}
                                aria-label={`Select ${displayName}`}
                                className="w-4 h-4 rounded border-slate-300 text-blue-600 mt-1 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 text-sm flex items-center gap-1.5 flex-wrap">
                                  <span>{displayName}</span>
                                  {(lead.is_auto_lead || lead.source === 'auto_leadfinder' || lead.requested_provider === 'Auto LeadFinder') ? (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-violet-50 border border-violet-200 text-violet-700 shrink-0">
                                      <Sparkles className="w-2.5 h-2.5" /> Auto
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 border border-teal-200 text-teal-700 shrink-0">
                                      <UserPlus className="w-2.5 h-2.5" /> Manual
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-slate-500 mt-0.5">{displayCategory || 'Uncategorized'}</div>
                              </div>
                            </div>
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200 capitalize shrink-0">
                              {ls}
                            </span>
                          </div>

                          <div className="text-xs text-slate-600 space-y-1">
                            <div className="flex items-center gap-1.5">
                              <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span>{[lead.city, lead.state, lead.country].filter(Boolean).join(', ') || 'Location not specified'}</span>
                            </div>
                            <div className="flex items-center gap-3 flex-wrap pt-1">
                              <span className={hasPhone ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                                {hasPhone ? 'Phone Available' : 'Phone Missing'}
                              </span>
                              <span className={hasEmail ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                                {hasEmail ? 'Email Available' : 'Email Missing'}
                              </span>
                              <span className={hasWebsite ? 'text-blue-600 font-medium' : 'text-slate-400'}>
                                {hasWebsite ? 'Website Available' : 'Website Missing'}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs" onClick={(e) => e.stopPropagation()}>
                            <span className="font-semibold text-slate-700">{completenessPct}% Complete · AI: {analysisState.label}</span>
                            <button
                              type="button"
                              onClick={() => handleOpenLeadDetail(lead._id)}
                              className="px-3 py-1 rounded-lg bg-blue-50 text-blue-700 font-semibold"
                            >
                              View Details
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : (
                /* GRID VIEW */
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                  {leads.map((lead: any, idx: number) => {
                    const displayName = lead.name || lead.business_name || 'Unnamed Business';
                    const initials = displayName
                      ? displayName.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase()
                      : 'L';
                    const palette = avatarPalettes[idx % avatarPalettes.length];
                    const analysisState = getLeadAnalysisDisplayState(lead, {
                      isTracked: analyzingLeadIds.has(lead._id),
                      isStarting: startingAnalysisId === lead._id,
                      ignoreTerminalBefore: analysisStartedAt[lead._id],
                    });
                    const isActivelyAnalyzing = analysisState.isActive;

                    return (
                      <div
                        key={lead._id}
                        onClick={() => handleOpenLeadDetail(lead._id)}
                        className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs hover:shadow-md hover:border-blue-300 transition-all cursor-pointer flex flex-col justify-between"
                      >
                        <div>
                          <div className="flex justify-between items-start gap-2 mb-3">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {(() => {
                                const displayCategory = getLeadCategoryDisplay(lead);
                                return displayCategory ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setFilterCategory(displayCategory);
                                      setPage(0);
                                    }}
                                    title={`Filter by category: ${displayCategory}`}
                                    className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 transition-colors cursor-pointer"
                                  >
                                    <Tag className="w-2.5 h-2.5 shrink-0" />
                                    <span>{displayCategory}</span>
                                  </button>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                                    Uncategorized
                                  </span>
                                );
                              })()}
                              {(lead.is_auto_lead || lead.source === 'auto_leadfinder' || lead.requested_provider === 'Auto LeadFinder') ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-violet-50 border border-violet-200 text-violet-700">
                                  <Sparkles className="w-2.5 h-2.5" /> Auto
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 border border-teal-200 text-teal-700">
                                  <UserPlus className="w-2.5 h-2.5" /> Manual
                                </span>
                              )}
                              {isAdmin && lead.visibility === 'hidden' && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 border border-amber-200 text-amber-700">
                                  <EyeOff className="w-2.5 h-2.5" /> Hidden
                                </span>
                              )}
                              {lead.easyadserver_sent && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 border border-emerald-200 text-emerald-700" title={`Sent to EasyAdServer (Contact #${lead.easyadserver_contact_id || ''})`}>
                                  <Send className="w-2.5 h-2.5" /> EasyAdServer
                                </span>
                              )}
                            </div>
                            <div onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={selectedIds.has(lead._id)}
                                onChange={() => toggleSelect(lead._id)}
                                className="w-4 h-4 rounded border-slate-300 text-blue-600 cursor-pointer"
                              />
                            </div>
                          </div>

                          <div className="flex gap-3">
                            <div className={`w-11 h-11 rounded-xl flex items-center justify-center font-bold text-sm border ${palette.bg} shrink-0`}>
                              {initials}
                            </div>
                            <div className="min-w-0">
                              <h4 className="font-bold text-slate-900 truncate text-base hover:text-blue-600 transition-colors">
                                {displayName}
                              </h4>
                              <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1 truncate">
                                <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                                {lead.city || lead.state || 'Location Available'}
                              </p>
                            </div>
                          </div>

                          <div className="mt-4 flex flex-col gap-1.5 text-xs text-slate-600" onClick={(e) => e.stopPropagation()}>
                            {lead.phone && (
                              <div className="flex items-center gap-2">
                                <Phone className="w-3.5 h-3.5 text-slate-400" />
                                <span className="font-mono">{lead.phone}</span>
                              </div>
                            )}
                            {lead.email && (
                              <div className="flex items-center gap-2">
                                <Mail className="w-3.5 h-3.5 text-slate-400" />
                                <span className="truncate">{lead.email}</span>
                              </div>
                            )}
                            {lead.website && (
                              <div className="flex items-center gap-2 text-blue-600">
                                <Globe className="w-3.5 h-3.5" />
                                <a href={lead.website} target="_blank" rel="noopener noreferrer" className="hover:underline truncate">
                                  {lead.website.replace(/^https?:\/\/(www\.)?/, '')}
                                </a>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="mt-5 pt-3.5 border-t border-slate-100 space-y-3">
                          <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                            <span className="text-slate-500 text-[10px] uppercase font-bold">AI Progress</span>
                            <span className="font-bold">{analysisState.progress}%</span>
                          </div>
                          <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${analysisState.status === 'completed' ? 'bg-teal-500' : analysisState.status === 'failed' ? 'bg-rose-500' : 'bg-blue-600'}`}
                              style={{ width: `${analysisState.progress}%` }}
                            />
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1" onClick={(e) => e.stopPropagation()}>
                            {analysisState.status === 'not_analyzed' ? (
                              <button
                                onClick={(e) => handleStartAnalysis(lead, e)}
                                disabled={!lead.website || startingAnalysisId === lead._id || isActivelyAnalyzing}
                                className="flex-1 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-blue-50 text-xs font-bold text-blue-600 shadow-2xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                              >
                                {isActivelyAnalyzing ? (
                                  <>
                                    <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin" /> Analyzing...
                                  </>
                                ) : (
                                  <>
                                    <Sparkles className="w-3.5 h-3.5" /> Analyze
                                  </>
                                )}
                              </button>
                            ) : analysisState.isActive ? (
                              <button
                                onClick={(e) => handleOpenAnalysisDrawer(lead, false, e)}
                                className="flex-1 px-3 py-2 rounded-xl bg-blue-50 border border-blue-200 text-xs font-semibold text-blue-700 shadow-2xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                              >
                                <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin" /> Analyzing...
                              </button>
                            ) : analysisState.status === 'completed' ? (
                              <button
                                onClick={(e) => handleOpenAnalysisDrawer(lead, false, e)}
                                className="flex-1 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 shadow-2xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                              >
                                <Sparkles className="w-3.5 h-3.5 text-blue-500" /> AI Insights
                              </button>
                            ) : (
                              <button
                                onClick={(e) => handleStartAnalysis(lead, e)}
                                disabled={!lead.website}
                                className="flex-1 px-3 py-2 rounded-xl border text-xs font-semibold shadow-2xs flex items-center justify-center gap-1.5 transition-all cursor-pointer bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100"
                              >
                                <RefreshCw className="w-3.5 h-3.5 text-rose-600" /> Retry
                              </button>
                            )}
                            {isEasyAdServerEnabled && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSendToEasyAdServer(lead);
                                }}
                                className={`p-2 border rounded-xl transition-all cursor-pointer ${lead.easyadserver_sent
                                  ? 'text-emerald-700 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                                  : 'text-slate-500 bg-white border-slate-200 hover:text-emerald-600 hover:border-emerald-200 hover:bg-emerald-50/50'
                                  }`}
                                title={lead.easyadserver_sent ? "Sent to EasyAdServer (Click to re-send)" : "Send to EasyAdServer (Option A)"}
                              >
                                <Send className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              onClick={(e) => handleOpenLeadDetail(lead._id, e)}
                              className="p-2 border border-slate-200 rounded-xl hover:bg-slate-50 text-slate-500 cursor-pointer"
                              title="Open Lead Details"
                            >
                              <ChevronRight className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Minimized Floating EasyAdServer Background Progress Bar */}
              {isEasyAdServerMinimized && (showEasyAdServerModal || activeEasJobId || easJobProgress) && (
                <div className="fixed bottom-5 right-5 z-50 w-80 bg-white rounded-2xl border border-slate-200 shadow-2xl p-3.5 space-y-2.5 animate-in slide-in-from-bottom-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-500 text-white flex items-center justify-center shrink-0">
                        {activeEasJobId ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {activeEasJobId
                            ? 'Sending to EasyAdServer...'
                            : easyAdServerResult
                              ? 'EasyAdServer Dispatch Done'
                              : 'Send to EasyAdServer'}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {activeEasJobId && easJobProgress
                            ? `${easJobProgress.processed_count || 0} / ${easJobProgress.total_to_send ?? easJobProgress.total_requested ?? 0} processed (${easJobProgress.successful_count || 0} sent)`
                            : easyAdServerResult
                              ? `${easyAdServerResult.successful_count || 0} sent, ${easyAdServerResult.failed_count || 0} failed`
                              : 'Ready to dispatch'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {activeEasJobId && (
                        <button
                          type="button"
                          onClick={handleCancelEasJob}
                          disabled={isCancellingEasJob}
                          title="Cancel background dispatch"
                          className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {isCancellingEasJob ? 'Stopping...' : 'Cancel'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setIsEasyAdServerMinimized(false);
                          setShowEasyAdServerModal(true);
                        }}
                        title="Maximize"
                        aria-label="Maximize EasyAdServer modal"
                        className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors cursor-pointer"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsEasyAdServerMinimized(false);
                          setShowEasyAdServerModal(false);
                          if (!activeEasJobId) {
                            setEasyAdServerResult(null);
                            setEasJobProgress(null);
                            setSingleLeadTarget(null);
                          }
                        }}
                        title={activeEasJobId ? 'Hide widget (job continues in background)' : 'Close'}
                        aria-label="Close minimized EasyAdServer widget"
                        className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {activeEasJobId && easJobProgress && (
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-300"
                        style={{
                          width: `${easJobProgress.total_to_send > 0
                            ? Math.min(100, Math.round(((easJobProgress.processed_count || 0) / easJobProgress.total_to_send) * 100))
                            : 0}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* PAGINATION */}
              <div className="flex flex-col sm:flex-row justify-between items-center px-5 py-3.5 bg-white border border-slate-200/70 rounded-2xl gap-4 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
                <span className="text-xs font-medium text-slate-500">
                  Showing <span className="font-bold text-slate-800">{total === 0 ? 0 : page * limit + 1}</span> to <span className="font-bold text-slate-800">{Math.min((page + 1) * limit, total)}</span> of <span className="font-bold text-slate-800">{total.toLocaleString()}</span> leads
                </span>

                <div className="flex items-center gap-1.5">
                  {(() => {
                    const scrollToTop = () => {
                      const mainEl = document.querySelector('main');
                      if (mainEl) {
                        mainEl.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    };
                    return (
                      <>
                        <button
                          disabled={page === 0}
                          onClick={() => { setPage(p => Math.max(0, p - 1)); scrollToTop(); }}
                          aria-label="Previous Page"
                          className="w-8 h-8 flex items-center justify-center rounded-full border border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:hover:bg-white transition-all text-xs cursor-pointer disabled:cursor-not-allowed"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>

                        {getPaginationPages(page, totalPages).map((item, idx) => {
                          if (typeof item === 'string') {
                            return (
                              <span
                                key={`ellipsis-${idx}`}
                                className="w-8 h-8 flex items-center justify-center text-xs font-semibold text-slate-400 select-none"
                              >
                                ...
                              </span>
                            );
                          }

                          const pageNum = item;
                          const isActive = pageNum === page;
                          return (
                            <button
                              key={pageNum}
                              onClick={() => { setPage(pageNum); scrollToTop(); }}
                              aria-current={isActive ? 'page' : undefined}
                              className={`w-8 h-8 rounded-full text-xs font-bold transition-all cursor-pointer ${isActive
                                ? 'bg-blue-600 text-white shadow-xs'
                                : 'bg-white border border-slate-200/80 text-slate-700 hover:bg-slate-50'
                                }`}
                            >
                              {pageNum + 1}
                            </button>
                          );
                        })}

                        <button
                          disabled={page >= totalPages - 1}
                          onClick={() => { setPage(p => Math.min(totalPages - 1, p + 1)); scrollToTop(); }}
                          aria-label="Next Page"
                          className="w-8 h-8 flex items-center justify-center rounded-full border border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:hover:bg-white transition-all text-xs cursor-pointer disabled:cursor-not-allowed"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </>
                    );
                  })()}
                </div>

                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span>Show</span>
                  <select
                    value={limit}
                    onChange={(e) => {
                      setLimit(Number(e.target.value));
                      setPage(0);
                      const mainEl = document.querySelector('main');
                      if (mainEl) mainEl.scrollTo({ top: 0, behavior: 'smooth' });
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 outline-none cursor-pointer"
                  >
                    <option value="10">10</option>
                    <option value="25">25</option>
                    <option value="50">50</option>
                    <option value="100">100</option>
                    <option value="500">500</option>
                    <option value="1000">1000</option>
                  </select>
                  <span>per page</span>
                </div>
              </div>

              {/* Admin Assign Leads Modal */}
              {isAssignModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
                  <div className="bg-white rounded-3xl border border-slate-200/80 shadow-2xl max-w-md w-full p-6 space-y-5 animate-in zoom-in-95">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                          <UserPlus className="w-5 h-5" />
                        </div>
                        <div>
                          <h3 className="text-base font-bold text-slate-900">Assign Selected Leads</h3>
                          <p className="text-xs text-slate-500">
                            Assigning <strong className="text-indigo-600 font-bold">{selectedIds.size}</strong> selected lead{selectedIds.size === 1 ? '' : 's'}.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsAssignModalOpen(false)}
                        className="w-8 h-8 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-slate-700 block">
                          Target User Account:
                        </label>
                        <select
                          value={assignTargetUserId}
                          onChange={(e) => {
                            const selId = e.target.value;
                            setAssignTargetUserId(selId);
                            const found = (Array.isArray(assignableUsersData) ? assignableUsersData : []).find((u) => u && u.id === selId);
                            setAssignTargetUserEmail(found ? found.email : '');
                          }}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50/50 text-slate-900 text-xs font-medium focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 cursor-pointer"
                        >
                          <option value="">Unassign (Clear User Assignment)</option>
                          {(Array.isArray(assignableUsersData) ? assignableUsersData : []).map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.full_name ? `${u.full_name} (${u.email})` : u.email} [{u.role}]
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-slate-700 block">
                          Lead Visibility:
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setAssignTargetVisibility('visible')}
                            className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${assignTargetVisibility === 'visible'
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                              }`}
                          >
                            <Eye className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Visible to User</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setAssignTargetVisibility('hidden')}
                            className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${assignTargetVisibility === 'hidden'
                              ? 'bg-amber-50 border-amber-300 text-amber-800 font-bold'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                              }`}
                          >
                            <EyeOff className="w-3.5 h-3.5 text-amber-600" />
                            <span>Hidden (Admin Only)</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setIsAssignModalOpen(false)}
                        className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          assignLeadsMutation.mutate({
                            userId: assignTargetUserId || null,
                            userEmail: assignTargetUserEmail || null,
                            visibility: assignTargetVisibility,
                          });
                        }}
                        disabled={assignLeadsMutation.isPending}
                        className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs cursor-pointer disabled:opacity-50"
                      >
                        {assignLeadsMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>Confirm Assignment</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Minimized Floating EasyAdServer Background Progress Bar */}
              {isEasyAdServerMinimized && (showEasyAdServerModal || activeEasJobId || easJobProgress) && (
                <div className="fixed bottom-5 right-5 z-50 w-80 bg-white rounded-2xl border border-slate-200 shadow-2xl p-3.5 space-y-2.5 animate-in slide-in-from-bottom-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-500 text-white flex items-center justify-center shrink-0">
                        {activeEasJobId ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {activeEasJobId
                            ? 'Sending to EasyAdServer...'
                            : easyAdServerResult
                              ? 'EasyAdServer Dispatch Done'
                              : 'Send to EasyAdServer'}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {activeEasJobId && easJobProgress
                            ? `${easJobProgress.processed_count || 0} / ${easJobProgress.total_to_send ?? easJobProgress.total_requested ?? 0} processed (${easJobProgress.successful_count || 0} sent)`
                            : easyAdServerResult
                              ? `${easyAdServerResult.successful_count || 0} sent, ${easyAdServerResult.failed_count || 0} failed`
                              : 'Ready to dispatch'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {activeEasJobId && (
                        <button
                          type="button"
                          onClick={handleCancelEasJob}
                          disabled={isCancellingEasJob}
                          title="Cancel background dispatch"
                          className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {isCancellingEasJob ? 'Stopping...' : 'Cancel'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setIsEasyAdServerMinimized(false);
                          setShowEasyAdServerModal(true);
                        }}
                        title="Maximize"
                        aria-label="Maximize EasyAdServer modal"
                        className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors cursor-pointer"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsEasyAdServerMinimized(false);
                          setShowEasyAdServerModal(false);
                          if (!activeEasJobId) {
                            setEasyAdServerResult(null);
                            setEasJobProgress(null);
                            setSingleLeadTarget(null);
                          }
                        }}
                        title={activeEasJobId ? 'Hide widget (job continues in background)' : 'Close'}
                        aria-label="Close minimized EasyAdServer widget"
                        className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {activeEasJobId && easJobProgress && (
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-300"
                        style={{
                          width: `${easJobProgress.total_to_send > 0
                            ? Math.min(100, Math.round(((easJobProgress.processed_count || 0) / easJobProgress.total_to_send) * 100))
                            : 0}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Export Mapping Modal */}
              {exportModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
                  <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-lg w-full p-6 space-y-5">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                      <div>
                        <h3 className="text-base font-bold text-slate-900">Export Column Mapping</h3>
                        <p className="text-xs text-slate-500">
                          {selectedIds.size > 0
                            ? `Exporting ${selectedIds.size} selected lead(s)`
                            : 'Exporting all accessible leads (filtered by stage if active)'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setExportModalOpen(false)}
                        className="w-8 h-8 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-700">Format:</span>
                      <button
                        type="button"
                        onClick={() => setExportFormat('excel')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${exportFormat === 'excel' ? 'bg-blue-50 border-blue-300 text-blue-700' : 'bg-white border-slate-200 text-slate-600'}`}
                      >
                        Excel (.xlsx)
                      </button>
                      <button
                        type="button"
                        onClick={() => setExportFormat('csv')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${exportFormat === 'csv' ? 'bg-blue-50 border-blue-300 text-blue-700' : 'bg-white border-slate-200 text-slate-600'}`}
                      >
                        CSV (.csv)
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
                      {[
                        ['name', 'Lead Name'],
                        ['category', 'Category'],
                        ['search_keyword', 'Search Keyword'],
                        ['lifecycle_status', 'Lifecycle Status'],
                        ['source', 'Source'],
                        ['collected_at', 'Collected Date'],
                        ['last_verified_at', 'Last Verified Date'],
                        ['phone', 'Primary Phone (IN First)'],
                        ['all_phones', 'All Phones'],
                        ['whatsapp_number', 'WhatsApp Number (IN First)'],
                        ['email', 'Primary Email'],
                        ['all_emails', 'All Emails'],
                        ['website', 'Website'],
                        ['social_links', 'Social Links'],
                        ['google_rating', 'Google Rating'],
                        ['review_count', 'Reviews Count'],
                        ['completeness_score', 'Completeness (%)'],
                        ['ai_score', 'AI Score'],
                        ['ai_status', 'AI Analysis Status'],
                        ['ai_summary', 'AI Executive Summary'],
                        ['next_action', 'Next Action'],
                        ['is_duplicate', 'Duplicate Flag'],
                        ['assigned_user_email', 'Assigned Owner'],
                        ['country', 'Country'],
                        ['state', 'State'],
                        ['district', 'District'],
                        ['city', 'City'],
                        ['area', 'Area'],
                        ['address', 'Address'],
                        ['google_maps_url', 'Google Maps URL'],
                      ].map(([key, label]) => {
                        const checked = exportColumns.includes(key);
                        return (
                          <label key={key} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-100 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setExportColumns((prev) =>
                                  prev.includes(key) ? prev.filter((c) => c !== key) : [...prev, key]
                                );
                              }}
                              className="rounded border-slate-300 text-blue-600"
                            />
                            <span>{label}</span>
                          </label>
                        );
                      })}
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setExportModalOpen(false)}
                        className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={exportColumns.length === 0}
                        onClick={() => {
                          handleExport(exportFormat, exportColumns);
                          setExportModalOpen(false);
                        }}
                        className="px-5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer disabled:opacity-50"
                      >
                        Download {exportFormat.toUpperCase()} ({exportColumns.length} cols)
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Minimized Floating EasyAdServer Background Progress Bar */}
              {isEasyAdServerMinimized && (showEasyAdServerModal || activeEasJobId || easJobProgress) && (
                <div className="fixed bottom-5 right-5 z-50 w-80 bg-white rounded-2xl border border-slate-200 shadow-2xl p-3.5 space-y-2.5 animate-in slide-in-from-bottom-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-500 text-white flex items-center justify-center shrink-0">
                        {activeEasJobId ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {activeEasJobId
                            ? 'Sending to EasyAdServer...'
                            : easyAdServerResult
                              ? 'EasyAdServer Dispatch Done'
                              : 'Send to EasyAdServer'}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {activeEasJobId && easJobProgress
                            ? `${easJobProgress.processed_count || 0} / ${easJobProgress.total_to_send ?? easJobProgress.total_requested ?? 0} processed (${easJobProgress.successful_count || 0} sent)`
                            : easyAdServerResult
                              ? `${easyAdServerResult.successful_count || 0} sent, ${easyAdServerResult.failed_count || 0} failed`
                              : 'Ready to dispatch'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {activeEasJobId && (
                        <button
                          type="button"
                          onClick={handleCancelEasJob}
                          disabled={isCancellingEasJob}
                          title="Cancel background dispatch"
                          className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {isCancellingEasJob ? 'Stopping...' : 'Cancel'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setIsEasyAdServerMinimized(false);
                          setShowEasyAdServerModal(true);
                        }}
                        title="Maximize"
                        aria-label="Maximize EasyAdServer modal"
                        className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors cursor-pointer"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsEasyAdServerMinimized(false);
                          setShowEasyAdServerModal(false);
                          if (!activeEasJobId) {
                            setEasyAdServerResult(null);
                            setEasJobProgress(null);
                            setSingleLeadTarget(null);
                          }
                        }}
                        title={activeEasJobId ? 'Hide widget (job continues in background)' : 'Close'}
                        aria-label="Close minimized EasyAdServer widget"
                        className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {activeEasJobId && easJobProgress && (
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-300"
                        style={{
                          width: `${easJobProgress.total_to_send > 0
                            ? Math.min(100, Math.round(((easJobProgress.processed_count || 0) / easJobProgress.total_to_send) * 100))
                            : 0}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* BULK ACTION CONFIRMATION MODAL */}
              {bulkConfirmDialog && (
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="bulk-confirm-title"
                  className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
                >
                  <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-6 space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 id="bulk-confirm-title" className="text-base font-bold text-slate-900">
                          {bulkConfirmDialog.type === 'delete'
                            ? `Delete ${selectedIds.size} Selected Lead${selectedIds.size === 1 ? '' : 's'}?`
                            : `Update Stage to "${bulkConfirmDialog.lifecycleStatus}"?`}
                        </h3>
                        <p className="text-xs text-slate-500 mt-1">
                          {bulkConfirmDialog.type === 'delete'
                            ? 'This will permanently remove the selected business records from your workspace. This action cannot be undone.'
                            : `This will update the lifecycle status of ${selectedIds.size} selected lead${selectedIds.size === 1 ? '' : 's'} to "${bulkConfirmDialog.lifecycleStatus}".`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setBulkConfirmDialog(null)}
                        aria-label="Close confirmation dialog"
                        className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setBulkConfirmDialog(null)}
                        className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                      >
                        Cancel
                      </button>
                      {bulkConfirmDialog.type === 'delete' ? (
                        <button
                          type="button"
                          disabled={bulkDeleteMutation.isPending}
                          onClick={() => bulkDeleteMutation.mutate()}
                          className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer disabled:opacity-50"
                        >
                          {bulkDeleteMutation.isPending ? 'Deleting...' : `Delete ${selectedIds.size} Lead${selectedIds.size === 1 ? '' : 's'}`}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={bulkLifecycleMutation.isPending}
                          onClick={() =>
                            bulkLifecycleMutation.mutate({
                              lifecycle_status: bulkConfirmDialog.lifecycleStatus || 'discovered',
                              verify_now: bulkConfirmDialog.verifyNow,
                            })
                          }
                          className="px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer disabled:opacity-50 capitalize"
                        >
                          {bulkLifecycleMutation.isPending ? 'Updating...' : `Confirm ${bulkConfirmDialog.lifecycleStatus}`}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Minimized Floating EasyAdServer Background Progress Bar */}
              {isEasyAdServerMinimized && (showEasyAdServerModal || activeEasJobId || easJobProgress) && (
                <div className="fixed bottom-5 right-5 z-50 w-80 bg-white rounded-2xl border border-slate-200 shadow-2xl p-3.5 space-y-2.5 animate-in slide-in-from-bottom-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-500 text-white flex items-center justify-center shrink-0">
                        {activeEasJobId ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {activeEasJobId
                            ? 'Sending to EasyAdServer...'
                            : easyAdServerResult
                              ? 'EasyAdServer Dispatch Done'
                              : 'Send to EasyAdServer'}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {activeEasJobId && easJobProgress
                            ? `${easJobProgress.processed_count || 0} / ${easJobProgress.total_to_send ?? easJobProgress.total_requested ?? 0} processed (${easJobProgress.successful_count || 0} sent)`
                            : easyAdServerResult
                              ? `${easyAdServerResult.successful_count || 0} sent, ${easyAdServerResult.failed_count || 0} failed`
                              : 'Ready to dispatch'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {activeEasJobId && (
                        <button
                          type="button"
                          onClick={handleCancelEasJob}
                          disabled={isCancellingEasJob}
                          title="Cancel background dispatch"
                          className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {isCancellingEasJob ? 'Stopping...' : 'Cancel'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setIsEasyAdServerMinimized(false);
                          setShowEasyAdServerModal(true);
                        }}
                        title="Maximize"
                        aria-label="Maximize EasyAdServer modal"
                        className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors cursor-pointer"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsEasyAdServerMinimized(false);
                          setShowEasyAdServerModal(false);
                          if (!activeEasJobId) {
                            setEasyAdServerResult(null);
                            setEasJobProgress(null);
                            setSingleLeadTarget(null);
                          }
                        }}
                        title={activeEasJobId ? 'Hide widget (job continues in background)' : 'Close'}
                        aria-label="Close minimized EasyAdServer widget"
                        className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {activeEasJobId && easJobProgress && (
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-300"
                        style={{
                          width: `${easJobProgress.total_to_send > 0
                            ? Math.min(100, Math.round(((easJobProgress.processed_count || 0) / easJobProgress.total_to_send) * 100))
                            : 0}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
            );
}

            export default function LeadsPage() {
  return (
            <Suspense fallback={<div className="w-full py-12 flex items-center justify-center text-sm text-slate-400">Loading leads...</div>}>
              <LeadsPageContent />
            </Suspense>
            );
}
