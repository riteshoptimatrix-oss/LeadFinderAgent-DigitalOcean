'use client';

import React, { useState, useEffect, useId, useRef, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { cn } from '@/src/lib/utils';
import { toast } from 'sonner';
import {
  X,
  User,
  Search,
  Target,
  Zap,
  Mail,
  MessageSquare,
  Activity,
  MapPin,
  Clock,
  Calendar,
  AlertCircle,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Globe,
  Phone,
  ArrowUpRight,
  ShieldCheck,
  Building2,
  Smartphone,
  Inbox,
  Copy,
  Check,
  RotateCcw,
} from 'lucide-react';
import {
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
  formatUserDate,
  formatUserDateTime,
  formatUserDateTooltip,
  getPaginationPages,
  getUserInitials,
  getUserPresenceMeta,
  getUserRoleMeta,
  getUserStatusMeta,
  getUserStatusValue,
} from '@/src/components/admin/userMeta';

interface UserDetailPanelProps {
  userId: string;
  workspaceTimezone?: string | null;
  onClose: () => void;
}

type ActivityTabId =
  | 'profile'
  | 'timeline'
  | 'searches'
  | 'leads'
  | 'ai'
  | 'emails'
  | 'whatsapp';

interface ActivityItemRecord {
  _id?: string;
  title?: string;
  description?: string;
  module?: string;
  activity_type?: string;
  campaign_name?: string;
  subject?: string;
  template_name?: string;
  status?: string;
  created_at?: string;
  keyword?: string;
  search_type?: string;
  location?: string;
  city?: string;
  state?: string;
  country?: string;
  provider?: string;
  completed_leads?: number;
  total_found?: number;
  name?: string;
  company_name?: string;
  website?: string;
  phone?: string;
  email?: string;
  source?: string;
  score?: number | null;
  overall_ai_score?: number | null;
  seo_score?: number | null;
  lead_name?: string;
  website_url?: string;
  total_pages?: number;
  analysis_type?: string;
  sent_count?: number;
  total_sent?: number;
}

function getActivityStatusMeta(status?: string): {
  label: string;
  badgeClass: string;
  dotClass: string;
} {
  const s = String(status || 'COMPLETED').toUpperCase();
  if (['COMPLETED', 'ACTIVE', 'VERIFIED', 'DELIVERED', 'READ', 'SENT'].includes(s)) {
    return {
      label: s.charAt(0) + s.slice(1).toLowerCase(),
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      dotClass: 'bg-emerald-500',
    };
  }
  if (['PENDING', 'QUEUED', 'PROCESSING', 'RUNNING', 'IN_PROGRESS', 'PARTIAL'].includes(s)) {
    return {
      label: s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' '),
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      dotClass: 'bg-amber-500 animate-pulse',
    };
  }
  if (['FAILED', 'BOUNCED', 'ERROR', 'STOPPED', 'CANCELLED'].includes(s)) {
    return {
      label: s.charAt(0) + s.slice(1).toLowerCase(),
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
      dotClass: 'bg-rose-500',
    };
  }
  return {
    label: s.charAt(0) + s.slice(1).toLowerCase(),
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    dotClass: 'bg-slate-400',
  };
}

function getTimelineIconMeta(type?: string, moduleName?: string) {
  if (moduleName === 'auth' || type === 'USER_REGISTER') {
    return { icon: User, bg: 'bg-blue-50 text-blue-600 border-blue-200' };
  }
  if (moduleName === 'search' || type === 'SEARCH_JOB') {
    return { icon: Search, bg: 'bg-emerald-50 text-emerald-600 border-emerald-200' };
  }
  if (moduleName === 'leads' || type === 'LEAD_CREATED') {
    return { icon: Target, bg: 'bg-teal-50 text-teal-600 border-teal-200' };
  }
  if (moduleName === 'ai_analysis' || type === 'AI_ANALYSIS') {
    return { icon: Zap, bg: 'bg-amber-50 text-amber-600 border-amber-200' };
  }
  if (moduleName === 'email' || type === 'EMAIL_CAMPAIGN') {
    return { icon: Mail, bg: 'bg-indigo-50 text-indigo-600 border-indigo-200' };
  }
  if (moduleName === 'whatsapp' || type === 'WHATSAPP_CAMPAIGN') {
    return { icon: MessageSquare, bg: 'bg-emerald-50 text-emerald-600 border-emerald-200' };
  }
  return { icon: ShieldCheck, bg: 'bg-slate-100 text-slate-600 border-slate-200' };
}

export default function UserDetailPanel({
  userId,
  workspaceTimezone: propTimezone,
  onClose,
}: UserDetailPanelProps) {
  const panelId = useId();
  const [activeTab, setActiveTab] = useState<ActivityTabId>('profile');
  const [page, setPage] = useState(1);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const limit = 15;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [onClose]);

  const handleTabChange = (tabId: ActivityTabId) => {
    setActiveTab(tabId);
    setPage(1);
    setSearchTerm('');
    setDebouncedSearch('');
    tabRefs.current[tabId]?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
    });
  };

  // Fetch User Profile & Lifetime Stats
  const {
    data: profileData,
    isLoading: loadingProfile,
    isError: errorProfile,
    refetch: refetchProfile,
  } = useQuery({
    queryKey: ['admin-user-profile', userId],
    queryFn: async () => {
      const res = await api.get(`/admin/users/${userId}/profile`);
      return res.data;
    },
    staleTime: 10000,
  });

  // Fetch Tab Specific Activity Data
  const {
    data: activityData,
    isLoading: loadingActivity,
    isFetching: fetchingActivity,
    isError: errorActivity,
    refetch: refetchActivity,
  } = useQuery({
    queryKey: ['admin-user-activity', userId, activeTab, page, debouncedSearch],
    queryFn: async () => {
      if (activeTab === 'profile') return null;
      const res = await api.get(`/admin/users/${userId}/activity/${activeTab}`, {
        params: {
          skip: (page - 1) * limit,
          limit,
          ...(debouncedSearch.trim() ? { search: debouncedSearch.trim() } : {}),
        },
      });
      return res.data;
    },
    enabled: activeTab !== 'profile',
    staleTime: 10000,
  });

  const tabs: Array<{
    id: ActivityTabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }> = useMemo(
    () => [
      { id: 'profile', label: 'Profile', icon: User },
      { id: 'timeline', label: 'Timeline', icon: Activity },
      { id: 'searches', label: 'Searches', icon: Search, count: profileData?.stats?.total_searches },
      { id: 'leads', label: 'Leads', icon: Target, count: profileData?.stats?.total_leads },
      { id: 'ai', label: 'AI Analysis', icon: Zap, count: profileData?.stats?.total_ai_analyses },
      { id: 'emails', label: 'Email', icon: Mail, count: profileData?.stats?.total_emails },
      {
        id: 'whatsapp',
        label: 'WhatsApp',
        icon: MessageSquare,
        count: profileData?.stats?.total_whatsapp,
      },
    ],
    [profileData?.stats]
  );

  const user = profileData?.profile;
  const stats = profileData?.stats;

  // Client-side filter fallback for tabs whose backend endpoint ignores `search` (timeline, emails, whatsapp)
  const rawItems: ActivityItemRecord[] = useMemo(
    () => (Array.isArray(activityData?.items) ? (activityData.items as ActivityItemRecord[]) : []),
    [activityData]
  );
  const clientSearchSupported =
    activeTab === 'timeline' || activeTab === 'emails' || activeTab === 'whatsapp';

  const currentItems = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q || !clientSearchSupported) return rawItems;
    return rawItems.filter((item) => {
      const haystack = [
        item.title,
        item.description,
        item.module,
        item.activity_type,
        item.campaign_name,
        item.subject,
        item.template_name,
        item.status,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [rawItems, debouncedSearch, clientSearchSupported]);

  const totalItems =
    clientSearchSupported && debouncedSearch.trim()
      ? currentItems.length
      : activityData?.total || 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / limit));

  const handleRefresh = () => {
    if (activeTab === 'profile') {
      refetchProfile();
    } else {
      refetchProfile();
      refetchActivity();
    }
  };

  const handleCopy = (value: string, key: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    toast.success('Copied to clipboard');
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx = idx;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    else return;

    e.preventDefault();
    const nextTab = tabs[nextIdx];
    handleTabChange(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  const roleMeta = getUserRoleMeta(user?.role);
  const statusMeta = getUserStatusMeta(getUserStatusValue(user));
  const presenceMeta = getUserPresenceMeta(user);
  const effectiveTimezone = propTimezone || profileData?.workspace_timezone || user?.timezone || 'UTC';
  const initial = getUserInitials(user);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px] animate-in fade-in"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${panelId}-title`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden animate-in slide-in-from-right duration-200"
      >
        {/* Top Header (Exact 1:1 Match with LeadDetailDrawer) */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 font-bold text-sm flex items-center justify-center shrink-0">
              {initial}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 id={`${panelId}-title`} className="text-base sm:text-lg font-bold text-slate-900 truncate">
                  {user?.full_name || 'User Activity'}
                </h2>
                {user?.role && (
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${roleMeta.badgeClass}`}
                  >
                    {roleMeta.label}
                  </span>
                )}
                {user && (
                  <>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${statusMeta.badgeClass}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                      {statusMeta.label}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${presenceMeta.badgeClass}`}
                      title={`Last active: ${presenceMeta.relativeLabel}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${presenceMeta.dotClass}`} />
                      {presenceMeta.label}
                    </span>
                  </>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {user?.email || 'Loading user profile...'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRefresh}
              title="Refresh activity data"
              aria-label="Refresh activity data"
              className="p-2 text-slate-500 hover:text-slate-900 bg-white border border-slate-200/80 hover:bg-slate-50 rounded-full transition-colors cursor-pointer"
            >
              <RefreshCw
                className={cn(
                  'w-4 h-4',
                  (fetchingActivity || loadingProfile) && 'animate-spin text-blue-600'
                )}
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close user activity drawer"
              className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-full transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Minimal Pill Navigation Bar (Exact 1:1 Match with Mail Sender) */}
        <div className="px-6 py-2.5 border-b border-slate-200 bg-white shrink-0">
          <div
            role="tablist"
            aria-label="User activity sections"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar"
          >
            {tabs.map((tab, idx) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[tab.id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`${panelId}-tab-${tab.id}`}
                  aria-selected={isActive}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => handleTabChange(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={cn(
                    'relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold transition-all duration-150 whitespace-nowrap cursor-pointer select-none flex-none',
                    isActive
                      ? 'bg-blue-50 text-blue-700 border border-blue-200/80 ring-2 ring-blue-500/10'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 border border-transparent'
                  )}
                >
                  <Icon
                    className={cn('w-3.5 h-3.5 shrink-0', isActive ? 'text-blue-600' : 'text-slate-400')}
                    aria-hidden="true"
                  />
                  <span>{tab.label}</span>
                  {tab.count !== undefined && tab.count > 0 && (
                    <span
                      className={cn(
                        'text-[10px] px-1.5 py-0.2 rounded-full font-bold tabular-nums',
                        isActive ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
                      )}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Content Area */}
        <div
          role="tabpanel"
          aria-labelledby={`${panelId}-tab-${activeTab}`}
          className="flex-1 overflow-y-auto p-6 bg-[#FAFAF8]/60 space-y-5"
        >
          {/* 1. PROFILE TAB */}
          {activeTab === 'profile' && (
            <div className="space-y-6 animate-in fade-in duration-150">
              {loadingProfile ? (
                <div className="space-y-5 animate-pulse">
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    {[1, 2, 3, 4, 5].map((i) => (
                      <div key={i} className="h-20 bg-white rounded-xl border border-slate-200" />
                    ))}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {[1, 2, 3, 4].map((i) => (
                      <div key={i} className="h-24 bg-white rounded-2xl border border-slate-200" />
                    ))}
                  </div>
                </div>
              ) : errorProfile ? (
                <div className="p-8 bg-white border border-rose-200 rounded-2xl text-center space-y-3 shadow-2xs">
                  <AlertCircle className="w-9 h-9 text-rose-500 mx-auto" aria-hidden="true" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Failed to load user profile
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      Please try again to fetch workspace profile details.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => refetchProfile()}
                    className={PRIMARY_PILL_BUTTON_CLASS}
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                </div>
              ) : (
                <>
                  {/* Lifetime Usage Statistics (Matches Leads Page KPI Cards) */}
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                        A. Lifetime Usage Statistics
                      </h3>
                      <span className="text-[11px] text-slate-400 font-medium">
                        Click a metric to inspect logs
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                      {[
                        {
                          label: 'Searches',
                          value: stats?.total_searches || 0,
                          dot: 'bg-blue-600',
                          tab: 'searches' as ActivityTabId,
                        },
                        {
                          label: 'Leads Gathered',
                          value: stats?.total_leads || 0,
                          dot: 'bg-emerald-500',
                          tab: 'leads' as ActivityTabId,
                        },
                        {
                          label: 'AI Scans',
                          value: stats?.total_ai_analyses || 0,
                          dot: 'bg-amber-500',
                          tab: 'ai' as ActivityTabId,
                        },
                        {
                          label: 'Emails',
                          value: stats?.total_emails || 0,
                          dot: 'bg-indigo-500',
                          tab: 'emails' as ActivityTabId,
                        },
                        {
                          label: 'WhatsApp',
                          value: stats?.total_whatsapp || 0,
                          dot: 'bg-teal-500',
                          tab: 'whatsapp' as ActivityTabId,
                        },
                      ].map((stat) => (
                        <button
                          key={stat.label}
                          type="button"
                          onClick={() => handleTabChange(stat.tab)}
                          className="text-left rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs hover:border-blue-300 hover:shadow-xs transition-all cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-[11px] font-semibold text-slate-500 truncate">
                              {stat.label}
                            </span>
                            <span className={`w-2 h-2 rounded-full shrink-0 ${stat.dot}`} />
                          </div>
                          <div className="mt-1 text-lg font-bold tracking-tight text-slate-900 tabular-nums">
                            {Number(stat.value).toLocaleString()}
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>

                  {/* Account & Contact Cards */}
                  <section className="space-y-2.5">
                    <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                      B. Account &amp; Workspace Details
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs flex items-start gap-3">
                        <div className="w-9 h-9 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
                          <Building2 className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                            Company
                          </p>
                          <p className="font-bold text-slate-900 text-sm mt-0.5 truncate">
                            {user?.company_name || 'Not provided'}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5 truncate">
                            {user?.industry || 'General Business'}
                          </p>
                        </div>
                      </div>

                      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100/80 flex items-center justify-center shrink-0">
                            <Smartphone className="w-4 h-4" aria-hidden="true" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                              Contact Info
                            </p>
                            <p className="font-bold text-slate-900 text-sm mt-0.5 truncate">
                              {user?.mobile_number || user?.phone || 'Not provided'}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5 truncate">{user?.email}</p>
                          </div>
                        </div>
                        {user?.email && (
                          <button
                            type="button"
                            onClick={() => handleCopy(user.email, 'email')}
                            aria-label="Copy email address"
                            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer shrink-0"
                          >
                            {copiedKey === 'email' ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>

                      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs flex items-start gap-3">
                        <div className="w-9 h-9 rounded-full bg-indigo-50 text-indigo-600 border border-indigo-100/80 flex items-center justify-center shrink-0">
                          <MapPin className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                            Location &amp; Locale
                          </p>
                          <p className="font-bold text-slate-900 text-sm mt-0.5 truncate">
                            {[user?.city, user?.state, user?.country].filter(Boolean).join(', ') ||
                              'Global / Unspecified'}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5 truncate">
                            {user?.timezone || 'UTC'}
                          </p>
                        </div>
                      </div>

                      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs flex items-start gap-3">
                        <div className="w-9 h-9 rounded-full bg-amber-50 text-amber-600 border border-amber-100/80 flex items-center justify-center shrink-0">
                          <Calendar className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                            Registration &amp; Login ({effectiveTimezone})
                          </p>
                          <p
                            className="font-bold text-slate-900 text-sm mt-0.5 truncate"
                            title={formatUserDateTooltip(user?.created_at, effectiveTimezone)}
                          >
                            Joined {formatUserDate(user?.created_at, '—', effectiveTimezone)}
                          </p>
                          <p
                            className="text-xs text-slate-500 mt-0.5 truncate"
                            title={formatUserDateTooltip(user?.last_login, effectiveTimezone)}
                          >
                            Last login: {formatUserDateTime(user?.last_login, 'Never', effectiveTimezone)}
                          </p>
                        </div>
                      </div>
                    </div>
                  </section>
                </>
              )}
            </div>
          )}

          {/* 2-7. ACTIVITY TABS */}
          {activeTab !== 'profile' && (
            <div className="space-y-4 animate-in fade-in duration-150">
              {/* Filter & Search Bar */}
              <div className="bg-white border border-slate-200/80 rounded-2xl p-3 shadow-2xs flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="relative flex-1 sm:max-w-sm">
                  <label htmlFor={`${panelId}-activity-search`} className="sr-only">
                    Filter {activeTab} records
                  </label>
                  <Search
                    aria-hidden="true"
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none"
                  />
                  <input
                    id={`${panelId}-activity-search`}
                    type="search"
                    placeholder={`Filter ${activeTab} records...`}
                    value={searchTerm}
                    onChange={(e) => {
                      setSearchTerm(e.target.value);
                      setPage(1);
                    }}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="w-full h-10 pl-9 pr-9 text-xs bg-slate-50/70 border border-slate-200/80 rounded-xl text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15 outline-none transition-all"
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchTerm('');
                        setPage(1);
                      }}
                      aria-label="Clear activity search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2.5 text-xs text-slate-500 font-medium px-1">
                  <span aria-live="polite">
                    Total: <strong className="text-slate-900 font-bold">{totalItems.toLocaleString()}</strong> records
                  </span>
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchTerm('');
                        setPage(1);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-semibold hover:bg-rose-100 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      Reset
                    </button>
                  )}
                </div>
              </div>

              {/* Loading Skeleton */}
              {loadingActivity ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs space-y-4">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className="flex items-center gap-4 animate-pulse">
                      <div className="w-9 h-9 rounded-full bg-slate-100 shrink-0" />
                      <div className="flex-1 space-y-2">
                        <div className="h-3 bg-slate-200/70 rounded w-1/3" />
                        <div className="h-2.5 bg-slate-100 rounded w-1/2" />
                      </div>
                      <div className="w-20 h-5 bg-slate-100 rounded-full" />
                    </div>
                  ))}
                </div>
              ) : errorActivity ? (
                <div className="p-8 bg-white border border-rose-200 rounded-2xl text-center space-y-3 shadow-2xs">
                  <AlertCircle className="w-9 h-9 text-rose-500 mx-auto" aria-hidden="true" />
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      Failed to load {activeTab} activity
                    </h4>
                    <p className="text-xs text-slate-500 mt-1">
                      Please check your connection and try again.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => refetchActivity()}
                    className={PRIMARY_PILL_BUTTON_CLASS}
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                </div>
              ) : currentItems.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center shadow-2xs">
                  <div className="w-11 h-11 rounded-full bg-slate-50 border border-slate-200/80 text-slate-400 flex items-center justify-center mx-auto mb-3">
                    <Inbox className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <h4 className="text-sm font-bold text-slate-900">
                    No {activeTab} records found
                  </h4>
                  <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                    {searchTerm
                      ? `No results matching "${searchTerm}". Try clearing your filter.`
                      : 'This user has not generated any activity in this module yet.'}
                  </p>
                </div>
              ) : (
                <>
                  {/* TIMELINE VIEW */}
                  {activeTab === 'timeline' && (
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs">
                      <div className="relative border-l-2 border-slate-200 ml-4 pl-6 space-y-4">
                        {currentItems.map((event, idx) => {
                          const config = getTimelineIconMeta(event.activity_type, event.module);
                          const EventIcon = config.icon;
                          const evtStatus = getActivityStatusMeta(event.status);
                          return (
                            <div key={event._id || idx} className="relative">
                              <div
                                className={`absolute -left-[35px] top-1 w-6 h-6 rounded-full border flex items-center justify-center bg-white shadow-2xs ${config.bg}`}
                              >
                                <EventIcon className="w-3 h-3" aria-hidden="true" />
                              </div>

                              <div className="bg-slate-50/70 hover:bg-slate-50 transition-colors p-4 rounded-xl border border-slate-200/70 space-y-2">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                                      {event.title}
                                    </h4>
                                    <span
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${evtStatus.badgeClass}`}
                                    >
                                      <span className={`w-1.5 h-1.5 rounded-full ${evtStatus.dotClass}`} />
                                      {evtStatus.label}
                                    </span>
                                  </div>
                                  <span
                                    className="text-[11px] font-medium text-slate-400 flex items-center gap-1 shrink-0"
                                    title={formatUserDateTooltip(event.created_at, effectiveTimezone)}
                                  >
                                    <Clock className="w-3 h-3" aria-hidden="true" />
                                    {formatUserDateTime(event.created_at, 'Recent', effectiveTimezone)}
                                  </span>
                                </div>

                                <p className="text-xs text-slate-600 leading-relaxed">
                                  {event.description}
                                </p>

                                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold text-slate-500">
                                  <span className="bg-white border border-slate-200 px-2 py-0.5 rounded-full">
                                    Module: {event.module}
                                  </span>
                                  <span className="bg-white border border-slate-200 px-2 py-0.5 rounded-full">
                                    Action: {event.activity_type}
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* SEARCHES TABLE */}
                  {activeTab === 'searches' && (
                    <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                      <div tabIndex={0} role="region" aria-label="User search history" className="overflow-x-auto">
                        <table className="w-full text-left border-separate border-spacing-0 text-xs">
                          <caption className="sr-only">User search job history</caption>
                          <thead className="bg-slate-50/95 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                            <tr>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Date &amp; Time</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Query / Keyword</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Location</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Provider</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200 text-center">Leads</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200 text-right">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {currentItems.map((job) => {
                              const st = getActivityStatusMeta(job.status);
                              return (
                                <tr key={job._id} className="hover:bg-slate-50/80 transition-colors">
                                  <td
                                    className="py-3 px-4 text-slate-500 whitespace-nowrap font-medium"
                                    title={formatUserDateTooltip(job.created_at, effectiveTimezone)}
                                  >
                                    {formatUserDateTime(job.created_at, '—', effectiveTimezone)}
                                  </td>
                                  <td className="py-3 px-4">
                                    <p className="font-semibold text-slate-900">
                                      {job.keyword || 'Search query'}
                                    </p>
                                    {job.search_type && (
                                      <span className="text-[11px] text-slate-400 capitalize">
                                        {job.search_type}
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 text-slate-600">
                                    <div className="flex items-center gap-1.5">
                                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                                      <span>
                                        {job.location ||
                                          [job.city, job.state, job.country]
                                            .filter(Boolean)
                                            .join(', ') ||
                                          'Global'}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="py-3 px-4 text-slate-600 uppercase font-mono text-[11px]">
                                    {job.provider || 'Google Maps'}
                                  </td>
                                  <td className="py-3 px-4 text-center">
                                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                                      {job.completed_leads || job.total_found || 0}
                                    </span>
                                  </td>
                                  <td className="py-3 px-4 text-right">
                                    <span
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${st.badgeClass}`}
                                    >
                                      <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} />
                                      {st.label}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* LEADS TABLE */}
                  {activeTab === 'leads' && (
                    <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                      <div tabIndex={0} role="region" aria-label="User collected leads" className="overflow-x-auto">
                        <table className="w-full text-left border-separate border-spacing-0 text-xs">
                          <caption className="sr-only">User leads activity</caption>
                          <thead className="bg-slate-50/95 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                            <tr>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Lead / Business</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Contact Info</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Location</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Source</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Status</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200 text-right">Created</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {currentItems.map((lead) => {
                              const st = getActivityStatusMeta(lead.status);
                              return (
                                <tr key={lead._id} className="hover:bg-slate-50/80 transition-colors">
                                  <td className="py-3 px-4">
                                    <p className="font-semibold text-slate-900">
                                      {lead.name || lead.company_name || 'Business Lead'}
                                    </p>
                                    {lead.website && (
                                      <a
                                        href={
                                          lead.website.startsWith('http')
                                            ? lead.website
                                            : `https://${lead.website}`
                                        }
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-[11px] text-blue-600 hover:underline flex items-center gap-1 mt-0.5"
                                      >
                                        <Globe className="w-3 h-3" aria-hidden="true" />
                                        <span className="truncate max-w-[180px]">
                                          {lead.website.replace(/^https?:\/\//, '')}
                                        </span>
                                        <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                                      </a>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 space-y-1">
                                    {lead.phone && (
                                      <div className="flex items-center gap-1.5 text-slate-700 font-mono">
                                        <Phone className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                                        <span>{lead.phone}</span>
                                      </div>
                                    )}
                                    {lead.email && (
                                      <div className="flex items-center gap-1.5 text-slate-700">
                                        <Mail className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                                        <span className="truncate max-w-[160px]">{lead.email}</span>
                                      </div>
                                    )}
                                    {!lead.phone && !lead.email && (
                                      <span className="text-slate-400">No direct contact</span>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 text-slate-600">
                                    {lead.location ||
                                      [lead.city, lead.state, lead.country]
                                        .filter(Boolean)
                                        .join(', ') ||
                                      'N/A'}
                                  </td>
                                  <td className="py-3 px-4 text-slate-600">
                                    <span className="bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase">
                                      {lead.source || 'Scraper'}
                                    </span>
                                  </td>
                                  <td className="py-3 px-4">
                                    <span
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${st.badgeClass}`}
                                    >
                                      <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} />
                                      {st.label}
                                    </span>
                                  </td>
                                  <td
                                    className="py-3 px-4 text-right text-slate-500 whitespace-nowrap font-medium"
                                    title={formatUserDateTooltip(lead.created_at, effectiveTimezone)}
                                  >
                                    {formatUserDate(lead.created_at, '—', effectiveTimezone)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* AI ANALYSIS TABLE */}
                  {activeTab === 'ai' && (
                    <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                      <div tabIndex={0} role="region" aria-label="User AI analyses" className="overflow-x-auto">
                        <table className="w-full text-left border-separate border-spacing-0 text-xs">
                          <caption className="sr-only">User AI analysis jobs</caption>
                          <thead className="bg-slate-50/95 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                            <tr>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Date</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Analyzed Target</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200 text-center">Score</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Details</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200 text-right">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {currentItems.map((job) => {
                              const score = job.score ?? job.overall_ai_score ?? job.seo_score;
                              const st = getActivityStatusMeta(job.status);
                              return (
                                <tr key={job._id} className="hover:bg-slate-50/80 transition-colors">
                                  <td
                                    className="py-3 px-4 text-slate-500 whitespace-nowrap font-medium"
                                    title={formatUserDateTooltip(job.created_at, effectiveTimezone)}
                                  >
                                    {formatUserDate(job.created_at, '—', effectiveTimezone)}
                                  </td>
                                  <td className="py-3 px-4">
                                    <p className="font-semibold text-slate-900">
                                      {job.lead_name || 'Website Analysis'}
                                    </p>
                                    {job.website_url && (
                                      <a
                                        href={job.website_url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-[11px] text-blue-600 hover:underline flex items-center gap-1 mt-0.5"
                                      >
                                        <Globe className="w-3 h-3" aria-hidden="true" />
                                        <span className="truncate max-w-[200px]">
                                          {job.website_url}
                                        </span>
                                        <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                                      </a>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 text-center">
                                    {score !== null && score !== undefined ? (
                                      <span
                                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                                          score >= 80
                                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                            : score >= 50
                                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                                              : 'bg-rose-50 text-rose-700 border-rose-200'
                                        }`}
                                      >
                                        {score}/100
                                      </span>
                                    ) : (
                                      <span className="text-slate-400">No score</span>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 text-slate-600">
                                    <div className="flex items-center gap-2 text-[11px]">
                                      <span>Pages: {job.total_pages || 1}</span>
                                      {job.analysis_type && (
                                        <span className="bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded-full text-[10px] uppercase font-semibold">
                                          {job.analysis_type}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-3 px-4 text-right">
                                    <span
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${st.badgeClass}`}
                                    >
                                      <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} />
                                      {st.label}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* EMAIL CAMPAIGNS TABLE */}
                  {activeTab === 'emails' && (
                    <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                      <div tabIndex={0} role="region" aria-label="User email campaigns" className="overflow-x-auto">
                        <table className="w-full text-left border-separate border-spacing-0 text-xs">
                          <caption className="sr-only">User email outreach campaigns</caption>
                          <thead className="bg-slate-50/95 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                            <tr>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Date</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Campaign Name</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Subject</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200 text-center">Sent</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200 text-right">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {currentItems.map((c) => {
                              const st = getActivityStatusMeta(c.status);
                              return (
                                <tr key={c._id} className="hover:bg-slate-50/80 transition-colors">
                                  <td
                                    className="py-3 px-4 text-slate-500 whitespace-nowrap font-medium"
                                    title={formatUserDateTooltip(c.created_at, effectiveTimezone)}
                                  >
                                    {formatUserDate(c.created_at, '—', effectiveTimezone)}
                                  </td>
                                  <td className="py-3 px-4 font-semibold text-slate-900">
                                    {c.campaign_name || 'Email Outreach'}
                                  </td>
                                  <td className="py-3 px-4 text-slate-600">
                                    <p className="truncate max-w-sm">{c.subject || 'Direct message'}</p>
                                  </td>
                                  <td className="py-3 px-4 text-center">
                                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                                      {c.sent_count || c.total_sent || 0}
                                    </span>
                                  </td>
                                  <td className="py-3 px-4 text-right">
                                    <span
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${st.badgeClass}`}
                                    >
                                      <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} />
                                      {st.label}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* WHATSAPP CAMPAIGNS TABLE */}
                  {activeTab === 'whatsapp' && (
                    <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                      <div tabIndex={0} role="region" aria-label="User WhatsApp campaigns" className="overflow-x-auto">
                        <table className="w-full text-left border-separate border-spacing-0 text-xs">
                          <caption className="sr-only">User WhatsApp broadcast campaigns</caption>
                          <thead className="bg-slate-50/95 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                            <tr>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Date</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Campaign Name</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200">Template</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200 text-center">Sent</th>
                              <th scope="col" className="py-3 px-4 border-b border-slate-200 text-right">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {currentItems.map((wa) => {
                              const st = getActivityStatusMeta(wa.status);
                              return (
                                <tr key={wa._id} className="hover:bg-slate-50/80 transition-colors">
                                  <td
                                    className="py-3 px-4 text-slate-500 whitespace-nowrap font-medium"
                                    title={formatUserDateTooltip(wa.created_at, effectiveTimezone)}
                                  >
                                    {formatUserDate(wa.created_at, '—', effectiveTimezone)}
                                  </td>
                                  <td className="py-3 px-4 font-semibold text-slate-900">
                                    {wa.campaign_name || 'WhatsApp Broadcast'}
                                  </td>
                                  <td className="py-3 px-4 text-slate-600">
                                    <span className="bg-teal-50 text-teal-700 border border-teal-200 px-2.5 py-0.5 rounded-full font-mono text-[10px] font-semibold">
                                      {wa.template_name || 'Standard'}
                                    </span>
                                  </td>
                                  <td className="py-3 px-4 text-center">
                                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-teal-50 text-teal-700 border border-teal-200">
                                      {wa.sent_count || wa.total_sent || 0}
                                    </span>
                                  </td>
                                  <td className="py-3 px-4 text-right">
                                    <span
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${st.badgeClass}`}
                                    >
                                      <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} />
                                      {st.label}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Pagination Footer (Matches Leads Page Circular Pills) */}
                  {totalPages > 1 && (
                    <div className="flex flex-col sm:flex-row items-center justify-between bg-white px-4 py-3 rounded-2xl border border-slate-200/80 shadow-2xs gap-3">
                      <span className="text-xs text-slate-500 font-medium">
                        Showing <strong className="text-slate-800">{(page - 1) * limit + 1}</strong>{' '}
                        to{' '}
                        <strong className="text-slate-800">
                          {Math.min(page * limit, totalItems)}
                        </strong>{' '}
                        of <strong className="text-slate-800">{totalItems.toLocaleString()}</strong>
                      </span>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                          disabled={page === 1}
                          aria-label="Previous Page"
                          className="w-8 h-8 flex items-center justify-center rounded-full border border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>

                        {getPaginationPages(page - 1, totalPages).map((item, idx) => {
                          if (typeof item === 'string') {
                            return (
                              <span
                                key={`ellipsis-${idx}`}
                                className="w-7 h-8 flex items-center justify-center text-xs font-semibold text-slate-400 select-none"
                              >
                                ...
                              </span>
                            );
                          }
                          const targetPage = item + 1;
                          const isActive = targetPage === page;
                          return (
                            <button
                              key={targetPage}
                              type="button"
                              onClick={() => setPage(targetPage)}
                              aria-current={isActive ? 'page' : undefined}
                              className={`w-8 h-8 rounded-full text-xs font-bold transition-all cursor-pointer ${
                                isActive
                                  ? 'bg-blue-600 text-white shadow-xs'
                                  : 'bg-white border border-slate-200/80 text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {targetPage}
                            </button>
                          );
                        })}

                        <button
                          type="button"
                          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                          disabled={page >= totalPages}
                          aria-label="Next Page"
                          className="w-8 h-8 flex items-center justify-center rounded-full border border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] font-medium text-slate-400">
            User ID: <span className="font-mono text-slate-600">{userId}</span>
          </span>
          <button type="button" onClick={onClose} className={SECONDARY_PILL_BUTTON_CLASS}>
            Close
          </button>
        </div>
      </aside>
    </div>
  );
}
