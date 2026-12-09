'use client';

import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { parseSafeDate } from '@/src/lib/dateUtils';
import { PageHeader } from '@/src/components/common/PageHeader';
import { toast } from 'sonner';
import {
  Plus,
  Play,
  Pause,
  Square,
  BarChart3,
  Clock,
  CheckCircle2,
  Sparkles,
  History,
  Users,
  Eye,
  X,
  Loader2,
  MapPin,
} from 'lucide-react';
import Link from 'next/link';

function formatDateTime(value?: string | null): string {
  const d = parseSafeDate(value);
  if (!d) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

function getAutoCampaignStatusBadge(status: string): string {
  switch (status) {
    case 'Running':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'Completed':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Target Not Reached':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Paused':
      return 'bg-yellow-50 text-yellow-800 border-yellow-200';
    case 'Failed':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'Cancelled':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    default:
      return 'bg-slate-50 text-slate-700 border-slate-200';
  }
}

export default function CampaignsPage() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'auto' | 'outreach'>('auto');
  const [page, setPage] = useState(0);
  const [limit] = useState(20);
  const [selectedAutoCampaign, setSelectedAutoCampaign] = useState<any | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('tab') === 'outreach') {
        setActiveTab('outreach');
      }
    }
  }, []);

  // Existing Outreach Campaigns
  const { data, isLoading } = useQuery({
    queryKey: ['campaigns', page, limit],
    queryFn: async () => {
      const res = await api.get(`/campaigns?skip=${page * limit}&limit=${limit}`);
      return res.data;
    },
    enabled: activeTab === 'outreach',
  });

  // Dynamic Auto LeadFinder Search Campaigns
  const { data: autoData, isLoading: autoLoading } = useQuery({
    queryKey: ['autoLeadfinderCampaigns', page, limit],
    queryFn: async () => {
      const res = await api.get(`/auto-leadfinder/campaigns?skip=${page * limit}&limit=${limit}`);
      return res.data;
    },
    refetchInterval: (query) => {
      const list = (query.state.data as any)?.data || [];
      return list.some((c: any) => c.status === 'Running') ? 4000 : 15000;
    },
  });

  useEffect(() => {
    if (typeof window === 'undefined' || selectedAutoCampaign) return;
    const sp = new URLSearchParams(window.location.search);
    const cid = sp.get('campaign_id');
    if (!cid) return;
    const list = autoData?.data || [];
    const match = list.find((c: any) => c.campaign_id === cid);
    if (match) {
      setSelectedAutoCampaign(match);
    } else if (autoData) {
      api.get(`/auto-leadfinder/campaigns/${cid}`).then((res) => {
        if (res.data?.data) setSelectedAutoCampaign(res.data.data);
      }).catch(() => {});
    }
  }, [autoData, selectedAutoCampaign]);

  const campaigns = data?.data || [];
  const total = data?.total || 0;

  const autoCampaigns = autoData?.data || [];
  const autoTotal = autoData?.total || 0;

  const actionMutation = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: string }) => {
      await api.post(`/campaigns/${id}/${action}`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['campaigns'] }),
  });

  const autoActionMutation = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: 'pause' | 'resume' | 'cancel' }) => {
      await api.post(`/auto-leadfinder/campaigns/${id}/${action}`);
    },
    onSuccess: (_res, vars) => {
      toast.success(`Campaign ${vars.action}d successfully.`);
      queryClient.invalidateQueries({ queryKey: ['autoLeadfinderCampaigns'] });
      queryClient.invalidateQueries({ queryKey: ['auto-leadfinder-settings'] });
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.detail || 'Failed to update campaign status.');
    },
  });

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'RUNNING': return 'text-blue-400 bg-blue-500/10 border-blue-500/20';
      case 'COMPLETED': return 'text-green-400 bg-green-500/10 border-green-500/20';
      case 'PARTIALLY_COMPLETED': return 'text-amber-500 bg-amber-500/10 border-amber-500/20';
      case 'FAILED': return 'text-red-400 bg-red-500/10 border-red-500/20';
      case 'PAUSED': return 'text-yellow-400 bg-yellow-500/10 border-yellow-500/20';
      case 'CANCELLED': return 'text-[#6B7280] bg-neutral-500/10 border-neutral-500/20';
      default: return 'text-[#111827] bg-[#FCFCFA] border-[#E7E5E4]';
    }
  };

  return (
    <div className="w-full space-y-6 pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <PageHeader
          title="Campaign Engine"
          description="Monitor Auto LeadFinder daily search campaigns and manage outreach campaigns."
        />
        <div className="flex items-center gap-2">
          <Link
            href="/dashboard/auto-leadfinder"
            className="px-4 py-2 bg-teal-50 hover:bg-teal-100 text-teal-700 border border-teal-200 rounded-xl text-xs font-semibold transition-colors flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" /> Auto LeadFinder
          </Link>
          <Link
            href="/dashboard/campaigns/builder"
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold transition-colors flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" /> New Outreach Campaign
          </Link>
        </div>
      </div>

      {/* Tab Switcher */}
      <div className="inline-flex items-center p-1 bg-slate-100 border border-slate-200/80 rounded-xl gap-1">
        <button
          type="button"
          onClick={() => {
            setActiveTab('auto');
            setPage(0);
          }}
          className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
            activeTab === 'auto'
              ? 'bg-white text-teal-700 shadow-2xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Auto LeadFinder Campaigns</span>
          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-teal-700 tabular-nums">
            {autoTotal}
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('outreach');
            setPage(0);
          }}
          className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
            activeTab === 'outreach'
              ? 'bg-white text-blue-700 shadow-2xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <BarChart3 className="w-3.5 h-3.5" />
          <span>Outreach Campaigns</span>
        </button>
      </div>

      {activeTab === 'auto' ? (
        <>
          {/* Auto LeadFinder Stats Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200/80 rounded-2xl p-5 flex items-center gap-4">
              <div className="p-3 bg-teal-50 text-teal-600 rounded-xl">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">Total Search Campaigns</p>
                <h3 className="text-2xl font-bold text-slate-900 tabular-nums">{autoTotal}</h3>
              </div>
            </div>
            <div className="bg-white border border-slate-200/80 rounded-2xl p-5 flex items-center gap-4">
              <div className="p-3 bg-blue-50 text-blue-600 rounded-xl">
                <Play className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">Running Now</p>
                <h3 className="text-2xl font-bold text-slate-900 tabular-nums">
                  {autoCampaigns.filter((c: any) => c.status === 'Running').length}
                </h3>
              </div>
            </div>
            <div className="bg-white border border-slate-200/80 rounded-2xl p-5 flex items-center gap-4">
              <div className="p-3 bg-emerald-50 text-emerald-600 rounded-xl">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">Unique Leads Saved</p>
                <h3 className="text-2xl font-bold text-slate-900 tabular-nums">
                  {autoCampaigns.reduce((acc: number, c: any) => acc + (c.unique_leads_count || 0), 0).toLocaleString()}
                </h3>
              </div>
            </div>
            <div className="bg-white border border-slate-200/80 rounded-2xl p-5 flex items-center gap-4">
              <div className="p-3 bg-amber-50 text-amber-600 rounded-xl">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">Duplicates Excluded</p>
                <h3 className="text-2xl font-bold text-slate-900 tabular-nums">
                  {autoCampaigns.reduce((acc: number, c: any) => acc + (c.duplicate_leads_count || 0), 0).toLocaleString()}
                </h3>
              </div>
            </div>
          </div>

          {/* Auto LeadFinder Campaigns Table */}
          <div className="bg-white border border-slate-200/80 rounded-2xl overflow-x-auto shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead className="bg-slate-50/80 border-b border-slate-200/70 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <tr>
                  <th className="px-5 py-3.5">Campaign</th>
                  <th className="px-4 py-3.5">Source</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5">Target Progress</th>
                  <th className="px-4 py-3.5">Areas (Done / Sched)</th>
                  <th className="px-4 py-3.5">Timing</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {autoLoading ? (
                  <tr>
                    <td colSpan={7} className="text-center py-12 text-slate-400">
                      <Loader2 className="w-5 h-5 animate-spin inline mr-2 text-blue-600" />
                      Loading Auto LeadFinder campaigns...
                    </td>
                  </tr>
                ) : autoCampaigns.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="text-center py-12 text-slate-500">
                      No Auto LeadFinder campaigns yet. Start a run from the Auto LeadFinder page.
                    </td>
                  </tr>
                ) : (
                  autoCampaigns.map((c: any) => (
                    <tr key={c.campaign_id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-5 py-4">
                        <div className="font-semibold text-slate-900 text-[13px]">{c.campaign_name}</div>
                        <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                          ID: {c.campaign_id.slice(-8)} · {c.target_city || 'Global'}
                        </div>
                      </td>
                      <td className="px-4 py-4">
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-teal-50 text-teal-700 border border-teal-200/80">
                          <Sparkles className="w-3 h-3" />
                          {c.source}
                        </span>
                      </td>
                      <td className="px-4 py-4">
                        <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold border ${getAutoCampaignStatusBadge(c.status)}`}>
                          {c.status}
                        </span>
                      </td>
                      <td className="px-4 py-4 min-w-[190px]">
                        <div className="flex items-center justify-between text-[11px] mb-1 tabular-nums">
                          <span className="font-bold text-slate-900">
                            {c.unique_leads_count} / {c.daily_target}
                          </span>
                          <span className="text-slate-500">{c.progress_pct}% ({c.duplicate_leads_count} dups)</span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              c.status === 'Completed' ? 'bg-emerald-500' : 'bg-blue-600'
                            }`}
                            style={{ width: `${Math.min(100, c.progress_pct || 0)}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-4 tabular-nums">
                        <div className="font-semibold text-slate-800">
                          {c.areas_completed} / {c.areas_scheduled} completed
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {c.areas_pending} pending · {c.areas_failed} failed
                        </div>
                      </td>
                      <td className="px-4 py-4">
                        <div className="text-slate-700 font-medium">
                          Started: {formatDateTime(c.campaign_start_at)}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          Last: {formatDateTime(c.last_execution_at)}
                        </div>
                        {c.next_scheduled_execution && (
                          <div className="text-[11px] text-teal-600 mt-0.5">
                            Next: {formatDateTime(c.next_scheduled_execution)}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedAutoCampaign(c)}
                            className="p-2 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg cursor-pointer"
                            title="View Area-Wise Results"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <Link
                            href={`/dashboard/search/history?campaign_id=${c.campaign_id}`}
                            className="p-2 text-slate-500 hover:text-amber-600 hover:bg-amber-50 rounded-lg"
                            title="View Search History"
                          >
                            <History className="w-4 h-4" />
                          </Link>
                          <Link
                            href={`/dashboard/leads?is_auto_lead=true&campaign_id=${c.campaign_id}`}
                            className="p-2 text-slate-500 hover:text-teal-600 hover:bg-teal-50 rounded-lg"
                            title="View Generated Leads"
                          >
                            <Users className="w-4 h-4" />
                          </Link>
                          {c.status === 'Running' && (
                            <button
                              type="button"
                              onClick={() => autoActionMutation.mutate({ id: c.campaign_id, action: 'pause' })}
                              className="p-2 text-amber-600 hover:bg-amber-50 rounded-lg cursor-pointer"
                              title="Pause Campaign"
                            >
                              <Pause className="w-4 h-4" />
                            </button>
                          )}
                          {(c.status === 'Paused' || c.status === 'Target Not Reached' || c.status === 'Failed') && (
                            <button
                              type="button"
                              onClick={() => autoActionMutation.mutate({ id: c.campaign_id, action: 'resume' })}
                              className="p-2 text-emerald-600 hover:bg-emerald-50 rounded-lg cursor-pointer"
                              title="Resume Campaign"
                            >
                              <Play className="w-4 h-4" />
                            </button>
                          )}
                          {(c.status === 'Running' || c.status === 'Paused') && (
                            <button
                              type="button"
                              onClick={() => {
                                if (window.confirm('Cancel this Auto LeadFinder campaign?')) {
                                  autoActionMutation.mutate({ id: c.campaign_id, action: 'cancel' });
                                }
                              }}
                              className="p-2 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                              title="Cancel Campaign"
                            >
                              <Square className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          {/* Existing Outreach Stats Summary */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            {[
              { label: 'Total Campaigns', value: total, icon: BarChart3, color: 'text-blue-500' },
              { label: 'Active', value: campaigns.filter((c: any) => c.status === 'RUNNING').length, icon: Play, color: 'text-green-500' },
              { label: 'Pending', value: campaigns.reduce((acc: any, c: any) => acc + (c.pending_count || 0), 0), icon: Clock, color: 'text-yellow-500' },
              { label: 'Completed', value: campaigns.filter((c: any) => c.status === 'COMPLETED').length, icon: CheckCircle2, color: 'text-purple-500' },
            ].map((stat, i) => (
              <div key={i} className="bg-white border border-[#E7E5E4] rounded-2xl p-6 flex items-center gap-4">
                <div className={`p-3 bg-[#FAFAF8] rounded-xl ${stat.color}`}>
                  <stat.icon className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-sm font-medium text-[#6B7280]">{stat.label}</p>
                  <h3 className="text-2xl font-bold text-[#111827]">{stat.value}</h3>
                </div>
              </div>
            ))}
          </div>

          {/* Existing Outreach Campaign List */}
          <div className="bg-[#FAFAF8] border border-[#E7E5E4] rounded-2xl overflow-hidden">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-white border-b border-[#E7E5E4] text-[#6B7280] font-medium">
                <tr>
                  <th className="px-6 py-4">Campaign Name</th>
                  <th className="px-6 py-4">Type</th>
                  <th className="px-6 py-4">Status</th>
                  <th className="px-6 py-4">Progress</th>
                  <th className="px-6 py-4">Recipients</th>
                  <th className="px-6 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7E5E4]">
                {isLoading ? (
                  <tr><td colSpan={6} className="text-center py-8 text-[#6B7280]">Loading campaigns...</td></tr>
                ) : campaigns.length === 0 ? (
                  <tr><td colSpan={6} className="text-center py-12 text-[#6B7280]">No campaigns found. Start by creating one.</td></tr>
                ) : campaigns.map((campaign: any) => {
                  const progress = campaign.total_count > 0 ? ((campaign.success_count + campaign.failure_count) / campaign.total_count) * 100 : 0;

                  return (
                    <tr key={campaign._id} className="hover:bg-[#F5F5F3] transition-colors group">
                      <td className="px-6 py-4">
                        <Link href={`/dashboard/campaigns/detail?id=${campaign._id}`} className="font-semibold text-[#111827] hover:text-blue-400 transition-colors">
                          {campaign.name}
                        </Link>
                        <div className="text-xs text-[#6B7280] mt-1">
                          {new Date(campaign.created_at).toLocaleDateString()}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <span className="px-2 py-1 bg-[#FCFCFA] rounded text-xs font-medium text-[#111827]">
                          {campaign.campaign_type}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <span className={`px-2.5 py-1 rounded-full text-xs font-bold uppercase tracking-wider border ${getStatusColor(campaign.status)}`}>
                          {campaign.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 w-48">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-2 bg-[#FCFCFA] rounded-full overflow-hidden">
                            <div className="h-full bg-blue-500" style={{ width: `${progress}%` }} />
                          </div>
                          <span className="text-xs text-[#6B7280]">{Math.round(progress)}%</span>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="text-sm text-[#111827]">{campaign.total_count}</div>
                        <div className="text-xs text-[#6B7280] mt-0.5">
                          <span className="text-green-500">{campaign.success_count}</span> ok / <span className="text-red-500">{campaign.failure_count}</span> err
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className="flex items-center justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                          {campaign.status === 'RUNNING' || campaign.status === 'QUEUED' ? (
                            <button onClick={() => actionMutation.mutate({ id: campaign._id, action: 'pause' })} className="p-2 text-yellow-500 hover:bg-yellow-500/10 rounded-lg">
                              <Pause className="w-4 h-4" />
                            </button>
                          ) : campaign.status === 'PAUSED' ? (
                            <button onClick={() => actionMutation.mutate({ id: campaign._id, action: 'resume' })} className="p-2 text-green-500 hover:bg-green-500/10 rounded-lg">
                              <Play className="w-4 h-4" />
                            </button>
                          ) : null}

                          {['RUNNING', 'QUEUED', 'PAUSED', 'SCHEDULED'].includes(campaign.status) && (
                            <button onClick={() => { if (confirm('Cancel campaign?')) actionMutation.mutate({ id: campaign._id, action: 'cancel' }); }} className="p-2 text-red-500 hover:bg-red-500/10 rounded-lg">
                              <Square className="w-4 h-4" />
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
        </>
      )}

      {/* Area-Wise Breakdown Modal */}
      {selectedAutoCampaign && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-slate-900">{selectedAutoCampaign.campaign_name}</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedAutoCampaign.unique_leads_count} / {selectedAutoCampaign.daily_target} unique leads ·{' '}
                  {selectedAutoCampaign.duplicate_leads_count} duplicates excluded
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAutoCampaign(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-100">
                  <tr>
                    <th className="px-3 py-2">Area</th>
                    <th className="px-3 py-2 text-right">Unique Leads</th>
                    <th className="px-3 py-2 text-right">Dups</th>
                    <th className="px-3 py-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(selectedAutoCampaign.area_queue_items || []).map((a: any, idx: number) => (
                    <tr key={`${a.area || a.locality}-${idx}`}>
                      <td className="px-3 py-2.5 font-medium text-slate-800 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{a.area || a.locality || '—'}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-slate-900 tabular-nums">
                        {a.leads_collected ?? 0}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-500 tabular-nums">
                        {a.duplicates ?? 0}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700">
                          {a.status || 'Pending'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-5 py-3.5 bg-slate-50/70 border-t border-slate-100 flex items-center justify-end gap-2 flex-wrap">
              <Link
                href={`/dashboard/leads?campaign_id=${selectedAutoCampaign.campaign_id}`}
                className="px-4 py-2 rounded-full bg-teal-50 hover:bg-teal-100 text-teal-700 border border-teal-200 text-xs font-semibold"
              >
                View Generated Leads
              </Link>
              <Link
                href={`/dashboard/search/history?campaign_id=${selectedAutoCampaign.campaign_id}`}
                className="px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
              >
                View in Search History
              </Link>
              <button
                type="button"
                onClick={() => setSelectedAutoCampaign(null)}
                className="px-4 py-2 rounded-full bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
