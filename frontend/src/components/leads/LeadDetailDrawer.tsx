'use client';

import React, { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  X,
  Building2,
  Phone,
  Mail,
  Globe,
  MapPin,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Clock,
  ShieldCheck,
  UserCheck,
  Copy,
  Check,
  ExternalLink,
  Activity,
  Loader2,
  Tag,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import api from '@/src/lib/axios';
import { getLeadAnalysisState } from '@/src/lib/leadAnalysisStatus';

interface LeadDetailDrawerProps {
  leadId: string | null;
  initialLead?: any;
  isOpen: boolean;
  onClose: () => void;
  onOpenFullPage: (leadId: string) => void;
  onStartAnalysis: (lead: any) => void;
  onOpenAnalysisTelemetry: (lead: any) => void;
  canEditLifecycle?: boolean;
}

const LIFECYCLE_DESCRIPTIONS: Record<string, string> = {
  discovered: 'Newly collected business record. Not yet enriched or qualified.',
  enriched: 'Contact details or AI website insights have been added.',
  qualified: 'Reviewed and ready for sales outreach.',
  contacted: 'Outreach has been started with this business.',
  excluded: 'Marked out of scope, invalid, or do-not-contact.',
};

const LIFECYCLE_STYLES: Record<string, string> = {
  discovered: 'bg-slate-100 text-slate-700 border-slate-200',
  enriched: 'bg-sky-50 text-sky-700 border-sky-200',
  qualified: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  contacted: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  excluded: 'bg-rose-50 text-rose-700 border-rose-200',
};

function computeCompleteness(lead: any): {
  score: number;
  available: string[];
  missing: string[];
} {
  const hasName = Boolean(lead?.name || lead?.business_name);
  const hasPhone = Boolean(lead?.phone || lead?.primary_phone);
  const hasEmail = Boolean(lead?.email || lead?.primary_email);
  const hasWebsite = Boolean(lead?.website && String(lead.website).trim());
  const hasLocation = Boolean(lead?.address || lead?.city || lead?.state || lead?.area);

  const available: string[] = [];
  const missing: string[] = [];

  (hasName ? available : missing).push('Business Name');
  (hasPhone ? available : missing).push('Phone');
  (hasEmail ? available : missing).push('Email');
  (hasWebsite ? available : missing).push('Website');
  (hasLocation ? available : missing).push('Location');

  const computed =
    (hasName ? 15 : 0) +
    (hasPhone ? 25 : 0) +
    (hasEmail ? 25 : 0) +
    (hasWebsite ? 20 : 0) +
    (hasLocation ? 15 : 0);

  const score = typeof lead?.completeness_score === 'number' ? lead.completeness_score : computed;
  return { score, available, missing };
}

function getCategoryLabel(lead: any): string {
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
      if (trimmed && trimmed.toUpperCase() !== 'UNCATEGORIZED') return trimmed;
    }
  }
  return 'Uncategorized';
}

export default function LeadDetailDrawer({
  leadId,
  initialLead,
  isOpen,
  onClose,
  onOpenFullPage,
  onStartAnalysis,
  onOpenAnalysisTelemetry,
  canEditLifecycle = true,
}: LeadDetailDrawerProps) {
  const queryClient = useQueryClient();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  const { data: fetchedLead, isLoading: isLeadLoading } = useQuery({
    queryKey: ['leadDetailDrawer', leadId],
    queryFn: async () => {
      const res = await api.get(`/leads/${leadId}`);
      return res.data;
    },
    enabled: isOpen && Boolean(leadId),
    staleTime: 15000,
  });

  const { data: activities = [], isLoading: isActivitiesLoading } = useQuery<any[]>({
    queryKey: ['leadDetailActivities', leadId],
    queryFn: async () => {
      try {
        const res = await api.get(`/crm/activities/lead/${leadId}`);
        return Array.isArray(res.data?.data) ? res.data.data : Array.isArray(res.data) ? res.data : [];
      } catch {
        return [];
      }
    },
    enabled: isOpen && Boolean(leadId),
    staleTime: 15000,
  });

  const lifecycleMutation = useMutation({
    mutationFn: async (payload: { lifecycle_status?: string; verify_now?: boolean }) => {
      const res = await api.patch(`/leads/${leadId}/lifecycle`, payload);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leadDetailDrawer', leadId] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leadsSummary'] });
      toast.success('Lead record updated');
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.detail || 'Failed to update lead status');
    },
  });

  if (!isOpen || !leadId) return null;

  const lead = fetchedLead || initialLead || {};
  const businessName = lead.name || lead.business_name || 'Unnamed Business';
  const category = getCategoryLabel(lead);
  const locationParts = [lead.address, lead.city, lead.state, lead.country].filter(Boolean);
  const analysisState = getLeadAnalysisState(lead);
  const completeness = computeCompleteness(lead);
  const lifecycle = String(lead.lifecycle_status || 'discovered').toLowerCase();
  const ai = lead.ai_analysis || {};
  const aiScore = lead.ai_score ?? ai.overall_score ?? ai.overall_ai_score ?? null;
  const aiSummary = ai.executive_summary || ai.summary || lead.description || null;
  const aiError = ai.error_message || ai.failure_reason || null;

  const sourceLabel =
    lead.is_auto_lead || lead.source === 'auto_leadfinder' || lead.requested_provider === 'Auto LeadFinder'
      ? 'Auto LeadFinder'
      : lead.source === 'google_maps'
        ? 'Google Maps'
        : lead.source === 'manual'
          ? 'Manual Entry'
          : lead.source || 'Search';

  const handleCopy = (value: string, key: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    toast.success('Copied to clipboard');
    setTimeout(() => setCopiedKey(null), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-business-name"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden animate-in slide-in-from-right duration-200"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 id="drawer-business-name" className="text-lg font-bold text-slate-900 truncate">
                {businessName}
              </h2>
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${LIFECYCLE_STYLES[lifecycle] || LIFECYCLE_STYLES.discovered}`}>
                {lifecycle}
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-500 mt-1">
              <Tag className="w-3.5 h-3.5 text-slate-400" />
              <span>{category}</span>
              {isLeadLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600 ml-1" />}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenFullPage(leadId)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Full Page
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close lead details"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* A. Business Overview */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5" /> A. Business Overview
            </h3>
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-sm">
              <div className="grid grid-cols-3 gap-2">
                <span className="text-xs text-slate-500">Business Name</span>
                <span className="col-span-2 font-semibold text-slate-900">{businessName}</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <span className="text-xs text-slate-500">Category</span>
                <span className="col-span-2 text-slate-800">{category}</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <span className="text-xs text-slate-500">Location</span>
                <span className="col-span-2 text-slate-800">
                  {locationParts.length > 0 ? locationParts.join(', ') : 'Not specified'}
                </span>
              </div>
              {aiSummary && (
                <div className="pt-2 border-t border-slate-100">
                  <span className="text-xs text-slate-500 block mb-1">Business Description</span>
                  <p className="text-xs text-slate-700 leading-relaxed">{aiSummary}</p>
                </div>
              )}
            </div>
          </section>

          {/* B. Contact Information */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5" /> B. Contact Information
            </h3>
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Phone className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="text-slate-500 w-16 shrink-0">Phone</span>
                  {lead.phone ? (
                    <a href={`tel:${lead.phone}`} className="font-mono font-medium text-slate-900 hover:text-blue-600 truncate">
                      {lead.phone}
                    </a>
                  ) : (
                    <span className="text-slate-400">Missing (not listed on source)</span>
                  )}
                </div>
                {lead.phone && (
                  <button
                    type="button"
                    onClick={() => handleCopy(lead.phone, 'phone')}
                    className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label="Copy phone number"
                  >
                    {copiedKey === 'phone' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Mail className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="text-slate-500 w-16 shrink-0">Email</span>
                  {lead.email ? (
                    <a href={`mailto:${lead.email}`} className="font-medium text-slate-900 hover:text-blue-600 truncate">
                      {lead.email}
                    </a>
                  ) : (
                    <span className="text-slate-400">Missing (can be enriched via website)</span>
                  )}
                </div>
                {lead.email && (
                  <button
                    type="button"
                    onClick={() => handleCopy(lead.email, 'email')}
                    className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label="Copy email address"
                  >
                    {copiedKey === 'email' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Globe className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="text-slate-500 w-16 shrink-0">Website</span>
                  {lead.website ? (
                    <a
                      href={lead.website.startsWith('http') ? lead.website : `https://${lead.website}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-blue-600 hover:underline truncate"
                    >
                      {lead.website.replace(/^https?:\/\/(www\.)?/, '').split('?')[0]}
                    </a>
                  ) : (
                    <span className="text-slate-400">Missing</span>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* C. Data Provenance */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" /> C. Data Provenance
              </h3>
              {canEditLifecycle && (
                <button
                  type="button"
                  onClick={() => lifecycleMutation.mutate({ verify_now: true })}
                  disabled={lifecycleMutation.isPending}
                  className="text-xs font-semibold text-blue-600 hover:text-blue-700 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${lifecycleMutation.isPending ? 'animate-spin' : ''}`} />
                  Mark Verified Today
                </button>
              )}
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-slate-400 block">Original Source</span>
                <span className="font-semibold text-slate-800">{sourceLabel}</span>
              </div>
              <div>
                <span className="text-slate-400 block">Collection Date</span>
                <span className="font-semibold text-slate-800">
                  {(lead.collected_at || lead.created_at)
                    ? new Date(lead.collected_at || lead.created_at).toLocaleDateString()
                    : 'Not recorded'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Last Verified Date</span>
                <span className={`font-semibold ${lead.last_verified_at ? 'text-emerald-700' : 'text-slate-500'}`}>
                  {lead.last_verified_at
                    ? new Date(lead.last_verified_at).toLocaleDateString()
                    : 'Not yet verified'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Search Keyword</span>
                <span className="font-semibold text-slate-800">{lead.search_keyword || '—'}</span>
              </div>
            </div>
          </section>

          {/* D. Data Quality & Duplicate Status */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" /> D. Data Quality &amp; Duplicates
            </h3>
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800">{completeness.score}% Complete</span>
                {lead.is_duplicate ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                    <AlertTriangle className="w-3 h-3" />
                    Possible Duplicate ({lead.duplicate_reason || 'matched'})
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    <CheckCircle2 className="w-3 h-3" /> Unique Record
                  </span>
                )}
              </div>
              <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${completeness.score >= 75 ? 'bg-emerald-500' : completeness.score >= 50 ? 'bg-blue-600' : 'bg-amber-400'}`}
                  style={{ width: `${completeness.score}%` }}
                />
              </div>
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <span className="text-slate-400 block mb-1">Available Fields</span>
                  <span className="text-slate-700">{completeness.available.join(', ') || 'None'}</span>
                </div>
                <div>
                  <span className="text-slate-400 block mb-1">Missing Fields</span>
                  <span className="text-slate-500">{completeness.missing.join(', ') || 'None'}</span>
                </div>
              </div>
            </div>
          </section>

          {/* E. Lead Management */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5" /> E. Lead Management
            </h3>
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <span className="text-slate-500 block">Lifecycle Status</span>
                  <span className="text-[11px] text-slate-400">{LIFECYCLE_DESCRIPTIONS[lifecycle]}</span>
                </div>
                <select
                  aria-label="Update lead lifecycle status"
                  disabled={!canEditLifecycle || lifecycleMutation.isPending}
                  value={lifecycle}
                  onChange={(e) => lifecycleMutation.mutate({ lifecycle_status: e.target.value })}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold text-slate-800 cursor-pointer disabled:opacity-50"
                >
                  <option value="discovered">Discovered</option>
                  <option value="enriched">Enriched</option>
                  <option value="qualified">Qualified</option>
                  <option value="contacted">Contacted</option>
                  <option value="excluded">Excluded</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <span className="text-slate-400 block">Assigned To</span>
                  <span className="font-semibold text-slate-800">{lead.assigned_user_email || 'Unassigned'}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Recommended Next Action</span>
                  <span className="font-semibold text-blue-700">{lead.next_action || 'Review lead details'}</span>
                </div>
              </div>
            </div>
          </section>

          {/* F. AI Analysis */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" /> F. AI Analysis
            </h3>
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <span className="font-semibold text-slate-900 block">
                    {analysisState.status === 'not_eligible'
                      ? 'Not Available (Website Required)'
                      : analysisState.status === 'not_analyzed'
                        ? 'Ready to Analyze'
                        : analysisState.isActive
                          ? `Analyzing (${analysisState.progress}%)`
                          : analysisState.status === 'completed'
                            ? `Completed${aiScore ? ` — Score: ${aiScore}/100` : ''}`
                            : 'Analysis Failed'}
                  </span>
                  {aiError && <p className="text-rose-600 mt-0.5">{aiError}</p>}
                </div>
                {analysisState.status === 'not_analyzed' || analysisState.status === 'failed' ? (
                  <button
                    type="button"
                    disabled={!lead.website}
                    onClick={() => onStartAnalysis(lead)}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer disabled:opacity-40"
                  >
                    {analysisState.status === 'failed' ? 'Retry Analysis' : 'Run Analysis'}
                  </button>
                ) : analysisState.status === 'completed' || analysisState.isActive ? (
                  <button
                    type="button"
                    onClick={() => onOpenAnalysisTelemetry(lead)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer"
                  >
                    {analysisState.isActive ? 'View Progress' : 'View AI Report'}
                  </button>
                ) : null}
              </div>
            </div>
          </section>

          {/* G. Activity History */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5" /> G. Activity History
            </h3>
            <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs">
              {isActivitiesLoading ? (
                <div className="flex items-center gap-2 text-slate-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading activity...
                </div>
              ) : activities.length === 0 ? (
                <p className="text-slate-400">
                  Record created on {(lead.collected_at || lead.created_at) ? new Date(lead.collected_at || lead.created_at).toLocaleDateString() : '—'}. No additional CRM activities yet.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {activities.slice(0, 8).map((act: any, idx: number) => (
                    <li key={act._id || idx} className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100 last:border-0 last:pb-0">
                      <div>
                        <span className="font-semibold text-slate-800">{act.activity_type || 'Update'}</span>
                        {act.description && <p className="text-slate-500 mt-0.5">{act.description}</p>}
                      </div>
                      <span className="text-[11px] text-slate-400 shrink-0">
                        {act.created_at ? new Date(act.created_at).toLocaleDateString() : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}
