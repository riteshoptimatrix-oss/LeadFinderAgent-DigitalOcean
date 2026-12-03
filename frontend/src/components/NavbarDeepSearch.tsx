'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  Search,
  X,
  Loader2,
  ArrowRight,
  Building2,
  MapPin,
  Compass,
  Globe,
  Users,
  History,
  Sparkles,
  Phone,
  Mail,
  LayoutGrid,
  Settings,
  BarChart3,
  Bot,
  Activity,
  Clock,
  Rocket,
} from 'lucide-react';
import api from '@/src/lib/axios';
import { cn } from '@/src/lib/utils';

type SearchScope = 'all' | 'leads' | 'jobs' | 'campaigns' | 'pages';

const RECENT_SEARCHES_KEY = 'optimatrix_recent_searches_v1';

interface SearchLeadItem {
  id?: string;
  _id?: string;
  name?: string;
  category?: string;
  city?: string;
  state?: string;
  phone?: string;
  primary_phone?: string;
  email?: string;
  google_rating?: number;
  ai_score?: number;
}

interface SearchJobItem {
  id?: string;
  _id?: string;
  job_id?: string;
  keyword?: string;
  city?: string;
  state?: string;
  country?: string;
  provider?: string;
  status?: string;
  total_leads?: number;
}

interface SearchCampaignItem {
  id: string;
  name: string;
  status?: string;
  channel: 'WhatsApp' | 'Email';
  href: string;
}

interface QuickNavItem {
  title: string;
  description: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  category: string;
  keywords: string[];
}

const QUICK_NAV_ITEMS: QuickNavItem[] = [
  {
    title: 'Dashboard Overview',
    description: 'Platform KPIs, live metrics & activity',
    href: '/dashboard',
    icon: BarChart3,
    category: 'Core',
    keywords: ['dashboard', 'home', 'overview', 'stats', 'kpi'],
  },
  {
    title: 'Leads Database',
    description: 'Inspect verified CRM leads & contact records',
    href: '/dashboard/leads',
    icon: Users,
    category: 'Leads',
    keywords: ['leads', 'contacts', 'database', 'crm', 'companies', 'prospects', 'all leads'],
  },
  {
    title: 'Search & Scrape Leads',
    description: 'Autonomous Google Maps & directory extraction',
    href: '/dashboard/search',
    icon: Search,
    category: 'Scraper',
    keywords: ['search', 'scrape', 'maps', 'extractor', 'finder', 'new search', 'google'],
  },
  {
    title: 'Auto LeadFinder',
    description: 'Scheduled recurring lead extraction automation',
    href: '/dashboard/auto-leadfinder',
    icon: Bot,
    category: 'Scraper',
    keywords: ['auto', 'schedule', 'cron', 'recurring', 'leadfinder', 'automation'],
  },
  {
    title: 'Search History',
    description: 'Review past extraction runs and session stats',
    href: '/dashboard/search/history',
    icon: History,
    category: 'Scraper',
    keywords: ['history', 'runs', 'past', 'sessions', 'logs', 'previous', 'jobs'],
  },
  {
    title: 'Lead Intelligence',
    description: 'AI website audits, scores & opportunity analytics',
    href: '/dashboard/intelligence',
    icon: Sparkles,
    category: 'Analytics',
    keywords: ['intelligence', 'ai analysis', 'score', 'audit', 'insights', 'opportunities'],
  },
  {
    title: 'WhatsApp Automation',
    description: 'Meta Cloud API messaging, templates & campaigns',
    href: '/dashboard/whatsapp-ai',
    icon: Mail,
    category: 'AI Agents',
    keywords: ['whatsapp', 'wa', 'chat', 'message', 'messages', 'outreach', 'campaign'],
  },
  {
    title: 'Calling AI Agent',
    description: 'Autonomous AI phone calls & voice qualification',
    href: '/dashboard/calling-ai',
    icon: Phone,
    category: 'AI Agents',
    keywords: ['call', 'voice', 'calling', 'phone', 'dialer', 'telephony', 'bant'],
  },
  {
    title: 'Email AI Agent',
    description: 'Cold email generation, SMTP & delivery sequences',
    href: '/dashboard/email-ai',
    icon: Mail,
    category: 'AI Agents',
    keywords: ['email', 'mail', 'sequence', 'cold email', 'inbox', 'smtp'],
  },
  {
    title: 'AI Content Generator',
    description: 'AI copywriting, marketing posts & scripts',
    href: '/dashboard/ai-content',
    icon: Sparkles,
    category: 'AI Tools',
    keywords: ['content', 'copy', 'ai content', 'copywriting', 'generate', 'text', 'linkedin'],
  },
  {
    title: 'CRM Pipeline',
    description: 'Manage sales stages, opportunities & deals',
    href: '/dashboard/crm',
    icon: LayoutGrid,
    category: 'Management',
    keywords: ['crm', 'pipeline', 'deals', 'stages', 'sales'],
  },
  {
    title: 'Settings',
    description: 'Account settings, API keys, SMTP & security',
    href: '/dashboard/settings',
    icon: Settings,
    category: 'System',
    keywords: ['settings', 'config', 'profile', 'keys', 'account', 'security'],
  },
  {
    title: 'System Health',
    description: 'Service diagnostics, workers & live telemetry',
    href: '/dashboard/system',
    icon: Activity,
    category: 'System',
    keywords: ['system', 'health', 'status', 'diagnostics', 'workers'],
  },
];

export default function NavbarDeepSearch() {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('all');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

  const [leadResults, setLeadResults] = useState<SearchLeadItem[]>([]);
  const [jobResults, setJobResults] = useState<SearchJobItem[]>([]);
  const [campaignResults, setCampaignResults] = useState<SearchCampaignItem[]>([]);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const saved = localStorage.getItem(RECENT_SEARCHES_KEY);
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const searchContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const saveRecentSearch = (query: string) => {
    const clean = query.trim();
    if (clean.length < 2) return;
    const next = [clean, ...recentSearches.filter((q) => q.toLowerCase() !== clean.toLowerCase())].slice(0, 5);
    setRecentSearches(next);
    try {
      localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  };

  const clearRecentSearches = () => {
    setRecentSearches([]);
    try {
      localStorage.removeItem(RECENT_SEARCHES_KEY);
    } catch {
      // Ignore storage errors
    }
  };

  // Debounced Deep Search across Leads, Search Runs, and Campaigns
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      setIsSearching(true);
      const lower = trimmed.toLowerCase();

      const [leadsRes, jobsRes, waRes, emailRes] = await Promise.allSettled([
        api.get('/leads', { params: { search: trimmed, limit: 8 } }),
        api.get('/search/history', { params: { limit: 25 } }),
        api.get('/whatsapp-ai/campaigns', { params: { limit: 20 } }),
        api.get('/email-ai/campaigns', { params: { limit: 20 } }),
      ]);

      if (cancelled) return;

      // 1. Leads
      if (leadsRes.status === 'fulfilled') {
        const items = leadsRes.value.data?.data || leadsRes.value.data || [];
        setLeadResults(Array.isArray(items) ? items : []);
      } else {
        setLeadResults([]);
      }

      // 2. Search Jobs
      if (jobsRes.status === 'fulfilled') {
        const rawJobs = jobsRes.value.data?.jobs || jobsRes.value.data?.data || jobsRes.value.data || [];
        const matchedJobs = (Array.isArray(rawJobs) ? rawJobs : []).filter((job: SearchJobItem) => {
          const text = [job.keyword, job.city, job.state, job.country, job.provider, job.status]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return text.includes(lower);
        });
        setJobResults(matchedJobs.slice(0, 5));
      } else {
        setJobResults([]);
      }

      // 3. Campaigns (WhatsApp + Email)
      const combinedCampaigns: SearchCampaignItem[] = [];
      if (waRes.status === 'fulfilled') {
        const waList = waRes.value.data?.campaigns || waRes.value.data?.data || waRes.value.data || [];
        (Array.isArray(waList) ? waList : []).forEach((c: { id?: string; _id?: string; name?: string; status?: string }) => {
          const name = c.name || 'WhatsApp Campaign';
          if (name.toLowerCase().includes(lower) || (c.status || '').toLowerCase().includes(lower)) {
            combinedCampaigns.push({
              id: String(c.id || c._id || name),
              name,
              status: c.status,
              channel: 'WhatsApp',
              href: '/dashboard/whatsapp-ai?tab=history',
            });
          }
        });
      }
      if (emailRes.status === 'fulfilled') {
        const emList = emailRes.value.data?.campaigns || emailRes.value.data?.data || emailRes.value.data || [];
        (Array.isArray(emList) ? emList : []).forEach((c: { id?: string; _id?: string; name?: string; status?: string }) => {
          const name = c.name || 'Email Campaign';
          if (name.toLowerCase().includes(lower) || (c.status || '').toLowerCase().includes(lower)) {
            combinedCampaigns.push({
              id: String(c.id || c._id || name),
              name,
              status: c.status,
              channel: 'Email',
              href: '/dashboard/email-ai',
            });
          }
        });
      }
      setCampaignResults(combinedCampaigns.slice(0, 5));
      setIsSearching(false);
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery]);

  // Filter Quick Nav items by search query
  const filteredNavItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return QUICK_NAV_ITEMS.slice(0, 6);
    }
    return QUICK_NAV_ITEMS.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.keywords.some((k) => k.includes(q))
    ).slice(0, 6);
  }, [searchQuery]);

  const visibleLeads = useMemo(
    () => (scope === 'all' || scope === 'leads' ? leadResults : []),
    [scope, leadResults]
  );
  const visibleJobs = useMemo(
    () => (scope === 'all' || scope === 'jobs' ? jobResults : []),
    [scope, jobResults]
  );
  const visibleCampaigns = useMemo(
    () => (scope === 'all' || scope === 'campaigns' ? campaignResults : []),
    [scope, campaignResults]
  );
  const visiblePages = useMemo(
    () => (scope === 'all' || scope === 'pages' ? filteredNavItems : []),
    [scope, filteredNavItems]
  );

  // Flat list for keyboard arrow navigation
  const selectableItems = useMemo(() => {
    const list: Array<{ id: string; href: string }> = [];

    visibleLeads.forEach((lead, i) => {
      const id = String(lead.id || lead._id || `lead-${i}`);
      list.push({ id: `lead-${id}`, href: `/dashboard/leads/detail?id=${id}` });
    });

    visibleJobs.forEach((job, i) => {
      const id = String(job.job_id || job.id || job._id || `job-${i}`);
      list.push({ id: `job-${id}`, href: `/dashboard/search/job/detail?id=${id}` });
    });

    visibleCampaigns.forEach((camp, i) => {
      list.push({ id: `camp-${camp.id}-${i}`, href: camp.href });
    });

    visiblePages.forEach((nav) => {
      list.push({ id: `nav-${nav.href}`, href: nav.href });
    });

    const trimmed = searchQuery.trim();
    if (trimmed) {
      list.push({
        id: 'action-search-leads',
        href: `/dashboard/leads?search=${encodeURIComponent(trimmed)}`,
      });
      list.push({
        id: 'action-scrape-leads',
        href: `/dashboard/search?keyword=${encodeURIComponent(trimmed)}`,
      });
      list.push({
        id: 'action-ai-content',
        href: '/dashboard/ai-content',
      });
    }

    return list;
  }, [visibleLeads, visibleJobs, visibleCampaigns, visiblePages, searchQuery]);

  // Keyboard shortcut Ctrl+K / Cmd+K
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setIsSearchOpen(true);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Outside click to close
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target as Node)) {
        setIsSearchOpen(false);
        setHighlightedIndex(-1);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectRoute = (href: string) => {
    if (searchQuery.trim().length >= 2) {
      saveRecentSearch(searchQuery);
    }
    setIsSearchOpen(false);
    searchInputRef.current?.blur();
    setHighlightedIndex(-1);
    router.push(href);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (highlightedIndex >= 0 && highlightedIndex < selectableItems.length) {
      handleSelectRoute(selectableItems[highlightedIndex].href);
      return;
    }
    const trimmed = searchQuery.trim();
    if (trimmed) {
      saveRecentSearch(trimmed);
      handleSelectRoute(`/dashboard/leads?search=${encodeURIComponent(trimmed)}`);
    } else {
      handleSelectRoute('/dashboard/leads');
    }
  };

  const handleInputChange = (val: string) => {
    setSearchQuery(val);
    setIsSearchOpen(true);
    setHighlightedIndex(-1);
    if (val.trim().length < 2) {
      setLeadResults([]);
      setJobResults([]);
      setCampaignResults([]);
      setIsSearching(false);
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIsSearchOpen(true);
      setHighlightedIndex((prev) => {
        if (selectableItems.length === 0) return -1;
        return prev < selectableItems.length - 1 ? prev + 1 : 0;
      });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIsSearchOpen(true);
      setHighlightedIndex((prev) => {
        if (selectableItems.length === 0) return -1;
        return prev > 0 ? prev - 1 : selectableItems.length - 1;
      });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (highlightedIndex >= 0 && highlightedIndex < selectableItems.length) {
        handleSelectRoute(selectableItems[highlightedIndex].href);
      } else {
        handleSearchSubmit(e);
      }
    } else if (e.key === 'Escape') {
      setIsSearchOpen(false);
      searchInputRef.current?.blur();
      setHighlightedIndex(-1);
    }
  };

  const totalHits = leadResults.length + jobResults.length + campaignResults.length + filteredNavItems.length;
  const trimmed = searchQuery.trim();

  // Compute starting index offsets for keyboard highlight
  const jobsOffset = visibleLeads.length;
  const campaignsOffset = jobsOffset + visibleJobs.length;
  const pagesOffset = campaignsOffset + visibleCampaigns.length;
  const actionsOffset = pagesOffset + visiblePages.length;

  return (
    <div className="flex-1 max-w-[540px] min-w-0 mx-1 sm:mx-2 relative z-10" ref={searchContainerRef}>
      <form onSubmit={handleSearchSubmit} className="relative w-full">
        <div className="relative flex items-center">
          {isSearching ? (
            <Loader2 className="w-4 h-4 text-blue-600 animate-spin absolute left-3.5 pointer-events-none" />
          ) : (
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
          )}
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onFocus={() => setIsSearchOpen(true)}
            onChange={(e) => handleInputChange(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Deep search leads, runs, campaigns, pages..."
            className={cn(
              'w-full h-10 bg-white hover:bg-slate-50/60 focus:bg-white border border-slate-200 rounded-xl pl-10 text-[13.5px] text-slate-900 placeholder:text-slate-400 outline-none transition-all duration-200 shadow-2xs',
              searchQuery.length > 0 ? 'pr-10' : 'pr-16 sm:pr-20',
              isSearchOpen
                ? 'border-blue-500 ring-2 ring-blue-600/20 bg-white'
                : 'focus-visible:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-600/20'
            )}
          />

          {searchQuery.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                handleInputChange('');
                searchInputRef.current?.focus();
              }}
              className="absolute right-2.5 p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <div className="absolute right-2.5 flex items-center gap-1 pointer-events-none">
              <span className="text-[10.5px] font-semibold text-slate-500 bg-slate-50 border border-slate-200/80 rounded-md px-1.5 py-0.5 shadow-2xs">
                Ctrl
              </span>
              <span className="text-[10.5px] font-semibold text-slate-500 bg-slate-50 border border-slate-200/80 rounded-md px-1.5 py-0.5 shadow-2xs">
                K
              </span>
            </div>
          )}
        </div>
      </form>

      {/* Deep Search Interactive Dropdown */}
      {isSearchOpen && (
        <div className="absolute left-0 right-0 top-full mt-2 bg-white border border-slate-200/80 rounded-2xl shadow-[0_12px_36px_rgba(15,23,42,0.1)] overflow-hidden z-50 text-left animate-in fade-in zoom-in-95 duration-100">
          {/* Scope Filter Pills */}
          <div className="px-3 py-2.5 bg-slate-50/70 border-b border-slate-100 flex items-center gap-1.5 overflow-x-auto">
            {(
              [
                { id: 'all', label: 'All', count: totalHits },
                { id: 'leads', label: 'Leads', count: leadResults.length },
                { id: 'jobs', label: 'Search Runs', count: jobResults.length },
                { id: 'campaigns', label: 'Campaigns', count: campaignResults.length },
                { id: 'pages', label: 'Pages', count: filteredNavItems.length },
              ] as const
            ).map((pill) => {
              const active = scope === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => {
                    setScope(pill.id);
                    setHighlightedIndex(-1);
                  }}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors whitespace-nowrap cursor-pointer',
                    active
                      ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                      : 'bg-white text-slate-600 border-slate-200/80 hover:bg-slate-100 hover:text-slate-900'
                  )}
                >
                  <span>{pill.label}</span>
                  {(trimmed.length >= 2 || pill.id === 'pages') && (
                    <span
                      className={cn(
                        'px-1.5 py-0.2 rounded-full text-[10px] font-bold',
                        active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                      )}
                    >
                      {pill.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="max-h-[460px] overflow-y-auto divide-y divide-slate-100">
            {/* RECENT SEARCHES (when empty) */}
            {!trimmed && recentSearches.length > 0 && (
              <div className="p-2.5 space-y-1.5">
                <div className="px-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <Clock className="w-3 h-3" />
                    Recent Deep Searches
                  </span>
                  <button
                    type="button"
                    onClick={clearRecentSearches}
                    className="text-[11px] font-semibold text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 px-1">
                  {recentSearches.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => handleInputChange(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200/80 text-xs font-medium transition-colors cursor-pointer"
                    >
                      <Search className="w-3 h-3 text-slate-400" />
                      <span>{item}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 1. MATCHING LEADS */}
            {visibleLeads.length > 0 && (
              <div className="py-1">
                <div className="px-3.5 py-1.5 bg-slate-50/70 border-b border-slate-100 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-blue-600" /> Matching Leads ({visibleLeads.length})
                  </span>
                  <span className="text-[10.5px] text-slate-400">Open lead profile</span>
                </div>
                <div className="p-1 space-y-0.5">
                  {visibleLeads.map((lead, idx) => {
                    const leadId = lead.id || lead._id || '';
                    const isHighlighted = highlightedIndex === idx;
                    const location = [lead.city, lead.state].filter(Boolean).join(', ');
                    const contact = lead.phone || lead.primary_phone || lead.email || '';
                    return (
                      <div
                        key={`lead-${leadId || idx}`}
                        onMouseEnter={() => setHighlightedIndex(idx)}
                        onClick={() => handleSelectRoute(`/dashboard/leads/detail?id=${leadId}`)}
                        className={cn(
                          'flex items-center justify-between px-3 py-2 rounded-xl text-left cursor-pointer transition-colors group',
                          isHighlighted ? 'bg-blue-50 text-blue-900' : 'hover:bg-slate-50 text-slate-800'
                        )}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
                          <div
                            className={cn(
                              'w-8 h-8 rounded-lg flex items-center justify-center shrink-0 text-xs font-bold',
                              isHighlighted ? 'bg-blue-600 text-white' : 'bg-blue-50 text-blue-600'
                            )}
                          >
                            <Building2 className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-[13px] font-semibold truncate text-slate-900">
                                {lead.name || 'Unnamed Business'}
                              </span>
                              {lead.google_rating ? (
                                <span className="text-[10.5px] font-semibold text-amber-600 bg-amber-50 px-1.5 py-0.2 rounded-full border border-amber-200/70 shrink-0">
                                  ★ {lead.google_rating}
                                </span>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-slate-500 truncate mt-0.5">
                              {lead.category && <span className="font-medium">{lead.category}</span>}
                              {lead.category && (location || contact) && <span>•</span>}
                              {location && (
                                <span className="inline-flex items-center gap-0.5">
                                  <MapPin className="w-3 h-3 text-slate-400 shrink-0" /> {location}
                                </span>
                              )}
                              {location && contact && <span>•</span>}
                              {contact && <span>{contact}</span>}
                            </div>
                          </div>
                        </div>
                        <ArrowRight
                          className={cn(
                            'w-4 h-4 shrink-0 transition-transform',
                            isHighlighted ? 'text-blue-600 translate-x-0.5' : 'text-slate-300 opacity-0 group-hover:opacity-100'
                          )}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 2. MATCHING SEARCH RUNS / JOBS */}
            {visibleJobs.length > 0 && (
              <div className="py-1">
                <div className="px-3.5 py-1.5 bg-slate-50/70 border-b border-slate-100 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-emerald-600" /> Extraction Runs ({visibleJobs.length})
                  </span>
                  <span className="text-[10.5px] text-slate-400">View job results</span>
                </div>
                <div className="p-1 space-y-0.5">
                  {visibleJobs.map((job, idx) => {
                    const itemIndex = jobsOffset + idx;
                    const jobId = String(job.job_id || job.id || job._id || idx);
                    const isHighlighted = highlightedIndex === itemIndex;
                    const loc = [job.city, job.state, job.country].filter(Boolean).join(', ');
                    return (
                      <div
                        key={`job-${jobId}`}
                        onMouseEnter={() => setHighlightedIndex(itemIndex)}
                        onClick={() => handleSelectRoute(`/dashboard/search/job/detail?id=${jobId}`)}
                        className={cn(
                          'flex items-center justify-between px-3 py-2 rounded-xl text-left cursor-pointer transition-colors group',
                          isHighlighted ? 'bg-emerald-50 text-emerald-950' : 'hover:bg-slate-50 text-slate-800'
                        )}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
                          <div
                            className={cn(
                              'w-8 h-8 rounded-lg flex items-center justify-center shrink-0',
                              isHighlighted ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-600'
                            )}
                          >
                            <Globe className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-[13px] font-semibold text-slate-900 truncate">
                                {job.keyword || 'Lead Search Run'}
                              </span>
                              {job.status && (
                                <span className="px-2 py-0.2 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 uppercase">
                                  {job.status}
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-slate-500 truncate block mt-0.5">
                              {[job.provider || 'Google Maps', loc].filter(Boolean).join(' • ')}
                            </span>
                          </div>
                        </div>
                        <ArrowRight
                          className={cn(
                            'w-4 h-4 shrink-0 transition-transform',
                            isHighlighted ? 'text-emerald-600 translate-x-0.5' : 'text-slate-300 opacity-0 group-hover:opacity-100'
                          )}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 3. MATCHING CAMPAIGNS */}
            {visibleCampaigns.length > 0 && (
              <div className="py-1">
                <div className="px-3.5 py-1.5 bg-slate-50/70 border-b border-slate-100 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Rocket className="w-3.5 h-3.5 text-amber-600" /> Campaigns ({visibleCampaigns.length})
                  </span>
                </div>
                <div className="p-1 space-y-0.5">
                  {visibleCampaigns.map((camp, idx) => {
                    const itemIndex = campaignsOffset + idx;
                    const isHighlighted = highlightedIndex === itemIndex;
                    return (
                      <div
                        key={`camp-${camp.id}-${idx}`}
                        onMouseEnter={() => setHighlightedIndex(itemIndex)}
                        onClick={() => handleSelectRoute(camp.href)}
                        className={cn(
                          'flex items-center justify-between px-3 py-2 rounded-xl text-left cursor-pointer transition-colors group',
                          isHighlighted ? 'bg-amber-50/70 text-amber-950' : 'hover:bg-slate-50 text-slate-800'
                        )}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
                          <div
                            className={cn(
                              'w-8 h-8 rounded-lg flex items-center justify-center shrink-0',
                              isHighlighted ? 'bg-amber-600 text-white' : 'bg-amber-50 text-amber-600'
                            )}
                          >
                            <Rocket className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-[13px] font-semibold text-slate-900 truncate">
                                {camp.name}
                              </span>
                              <span className="px-2 py-0.2 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200/70">
                                {camp.channel}
                              </span>
                            </div>
                            {camp.status && (
                              <span className="text-[11px] text-slate-500 capitalize block mt-0.5">
                                Status: {camp.status.toLowerCase()}
                              </span>
                            )}
                          </div>
                        </div>
                        <ArrowRight className="w-4 h-4 shrink-0 text-slate-300 group-hover:text-amber-600" />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 4. PAGES & QUICK NAVIGATION */}
            {visiblePages.length > 0 && (
              <div className="py-1">
                <div className="px-3.5 py-1.5 bg-slate-50/70 border-b border-slate-100 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Compass className="w-3.5 h-3.5 text-indigo-600" />{' '}
                    {trimmed ? 'Matching Pages & Tools' : 'Quick Navigation'}
                  </span>
                </div>
                <div className="p-1 space-y-0.5">
                  {visiblePages.map((nav, j) => {
                    const itemIndex = pagesOffset + j;
                    const isHighlighted = highlightedIndex === itemIndex;
                    const IconComp = nav.icon;
                    return (
                      <div
                        key={`nav-${nav.href}`}
                        onMouseEnter={() => setHighlightedIndex(itemIndex)}
                        onClick={() => handleSelectRoute(nav.href)}
                        className={cn(
                          'flex items-center justify-between px-3 py-2 rounded-xl text-left cursor-pointer transition-colors group',
                          isHighlighted ? 'bg-indigo-50/80 text-indigo-950' : 'hover:bg-slate-50 text-slate-800'
                        )}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
                          <div
                            className={cn(
                              'w-8 h-8 rounded-lg flex items-center justify-center shrink-0',
                              isHighlighted ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-600'
                            )}
                          >
                            <IconComp className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-[13px] font-semibold text-slate-900 truncate">
                                {nav.title}
                              </span>
                              <span className="text-[10px] uppercase font-semibold text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded shrink-0">
                                {nav.category}
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-400 truncate block mt-0.5">
                              {nav.description}
                            </span>
                          </div>
                        </div>
                        <ArrowRight
                          className={cn(
                            'w-4 h-4 shrink-0 transition-transform',
                            isHighlighted ? 'text-indigo-600 translate-x-0.5' : 'text-slate-300 opacity-0 group-hover:opacity-100'
                          )}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 5. DEEP SEARCH ACTIONS */}
            {trimmed && (
              <div className="py-1">
                <div className="px-3.5 py-1.5 bg-slate-50/70 border-b border-slate-100 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-blue-600" /> Quick Actions
                  </span>
                </div>
                <div className="p-1 space-y-0.5">
                  {[
                    {
                      id: 'action-search-leads',
                      href: `/dashboard/leads?search=${encodeURIComponent(trimmed)}`,
                      title: `Search all leads for "${trimmed}"`,
                      sub: 'Open full CRM leads table filtered by this query',
                      icon: Search,
                      accent: 'blue',
                    },
                    {
                      id: 'action-scrape-leads',
                      href: `/dashboard/search?keyword=${encodeURIComponent(trimmed)}`,
                      title: `Start new scraper search for "${trimmed}"`,
                      sub: 'Launch Google Maps / directory lead extraction',
                      icon: Globe,
                      accent: 'emerald',
                    },
                    {
                      id: 'action-ai-content',
                      href: '/dashboard/ai-content',
                      title: `Open AI Content Generator for "${trimmed}"`,
                      sub: 'Draft outreach emails, LinkedIn posts, or scripts',
                      icon: Sparkles,
                      accent: 'indigo',
                    },
                  ].map((act, idx) => {
                    const actIdx = actionsOffset + idx;
                    const isHighlighted = highlightedIndex === actIdx;
                    const ActIcon = act.icon;
                    return (
                      <div
                        key={act.id}
                        onMouseEnter={() => setHighlightedIndex(actIdx)}
                        onClick={() => handleSelectRoute(act.href)}
                        className={cn(
                          'flex items-center justify-between px-3 py-2 rounded-xl text-left cursor-pointer transition-colors group',
                          isHighlighted ? 'bg-blue-50 text-blue-900' : 'hover:bg-slate-50 text-slate-800'
                        )}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div
                            className={cn(
                              'w-8 h-8 rounded-lg flex items-center justify-center shrink-0',
                              isHighlighted ? 'bg-blue-600 text-white' : 'bg-blue-50 text-blue-600'
                            )}
                          >
                            <ActIcon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <span className="text-[13px] font-semibold text-slate-900 block truncate">
                              {act.title}
                            </span>
                            <span className="text-[11px] text-slate-400 truncate block mt-0.5">
                              {act.sub}
                            </span>
                          </div>
                        </div>
                        <ArrowRight className="w-4 h-4 shrink-0 text-slate-300 group-hover:text-blue-600" />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Footer Helper Bar */}
          <div className="px-3.5 py-2 bg-slate-50/90 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1">
                <kbd className="px-1 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-mono shadow-2xs">↑</kbd>
                <kbd className="px-1 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-mono shadow-2xs">↓</kbd>
                <span>Navigate</span>
              </span>
              <span className="flex items-center gap-1">
                <kbd className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-mono shadow-2xs">↵</kbd>
                <span>Select</span>
              </span>
              <span className="flex items-center gap-1">
                <kbd className="px-1 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-mono shadow-2xs">Esc</kbd>
                <span>Close</span>
              </span>
            </div>
            <span className="text-[10.5px] font-semibold text-blue-600">OptiMatrix Deep Search</span>
          </div>
        </div>
      )}
    </div>
  );
}
