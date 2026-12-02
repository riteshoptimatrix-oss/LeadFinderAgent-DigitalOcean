'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import {
  ShieldCheck,
  RefreshCw,
  Loader2,
  Ban,
  Plus,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  Info,
} from 'lucide-react';
import { toast } from 'sonner';

function DnsStatusPill({ status }: { status?: string }) {
  const s = status || 'Not Configured';
  const styles: Record<string, string> = {
    Verified: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
    Pending: 'bg-amber-50 text-amber-700 border-amber-200/80',
    Failed: 'bg-rose-50 text-rose-700 border-rose-200/80',
    'Unable to Verify': 'bg-slate-100 text-slate-600 border-slate-200/80',
    'Not Configured': 'bg-slate-50 text-slate-500 border-slate-200/80',
  };
  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${styles[s] || styles['Not Configured']}`}>
      {s === 'Verified' && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
      {s === 'Pending' && <Clock className="w-3 h-3 text-amber-600" />}
      {s === 'Failed' && <AlertTriangle className="w-3 h-3 text-rose-600" />}
      {s === 'Unable to Verify' && <HelpCircle className="w-3 h-3 text-slate-500" />}
      <span>{s}</span>
    </span>
  );
}

export default function SenderReadinessAndSuppression({
  senderEmail,
  senderName,
  providerName,
  smtpStatus,
}: {
  senderEmail: string;
  senderName: string;
  providerName?: string;
  smtpStatus: string;
}) {
  const queryClient = useQueryClient();
  const [dkimSelector, setDkimSelector] = useState('');
  const [newSuppressEmail, setNewSuppressEmail] = useState('');
  const [newSuppressReason, setNewSuppressReason] = useState('manual');

  const domain = senderEmail.includes('@') ? senderEmail.split('@')[1].trim().toLowerCase() : '';

  const {
    data: dnsHealth,
    isLoading: dnsLoading,
    isFetching: dnsFetching,
    refetch: refetchDns,
  } = useQuery({
    queryKey: ['email-dns-health', domain, dkimSelector],
    queryFn: async () => {
      const res = await api.get('/settings/email-provider/dns-health', {
        params: {
          email: senderEmail,
          ...(dkimSelector.trim() ? { dkim_selector: dkimSelector.trim() } : {}),
        },
      });
      return res.data;
    },
    enabled: Boolean(domain && domain.includes('.')),
    refetchOnWindowFocus: false,
  });

  const { data: suppressionData, isLoading: suppressionLoading } = useQuery({
    queryKey: ['email-suppression-list'],
    queryFn: async () => {
      const res = await api.get('/email-ai/suppression', { params: { limit: 25 } });
      return res.data;
    },
    refetchOnWindowFocus: false,
  });

  const addSuppressionMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post('/email-ai/suppression', {
        email: newSuppressEmail.trim().toLowerCase(),
        reason: newSuppressReason,
      });
      return res.data;
    },
    onSuccess: () => {
      toast.success('Recipient added to suppression list.');
      setNewSuppressEmail('');
      queryClient.invalidateQueries({ queryKey: ['email-suppression-list'] });
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.detail || 'Failed to add suppression entry.');
    },
  });

  const removeSuppressionMutation = useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/email-ai/suppression/${encodeURIComponent(id)}`);
    },
    onSuccess: () => {
      toast.success('Removed from suppression list.');
      queryClient.invalidateQueries({ queryKey: ['email-suppression-list'] });
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.detail || 'Failed to remove suppression entry.');
    },
  });

  const suppressedList: Array<any> = Array.isArray(suppressionData?.data) ? suppressionData.data : [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* LEFT: Sender Readiness & Domain Authentication (SPF / DKIM / DMARC) */}
      <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Sender Readiness &amp; Domain Verification</h3>
              <p className="text-xs text-slate-500">Live DNS checks for SPF, DKIM, DMARC, and MX records</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <DnsStatusPill status={dnsHealth?.domain_verification_status} />
            <button
              type="button"
              onClick={() => refetchDns()}
              disabled={!domain || dnsFetching}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-50/80 hover:bg-slate-100 border border-slate-200/80 text-slate-700 transition-all cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${dnsFetching ? 'animate-spin text-blue-600' : 'text-slate-500'}`} />
              <span>Verify DNS</span>
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {/* Identity Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-xl bg-slate-50/60 border border-slate-200/70 text-xs">
            <div className="min-w-0">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">Sender Email</span>
              <span className="font-semibold text-slate-800 truncate block mt-0.5">{senderEmail || 'Not set'}</span>
            </div>
            <div className="min-w-0">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">Sender Name</span>
              <span className="font-semibold text-slate-800 truncate block mt-0.5">{senderName || 'Not set'}</span>
            </div>
            <div className="min-w-0">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">Sending Domain</span>
              <span className="font-mono font-semibold text-slate-800 truncate block mt-0.5">{domain || '—'}</span>
            </div>
            <div className="min-w-0">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">SMTP Auth</span>
              <span className="font-semibold text-slate-800 truncate block mt-0.5">
                {providerName || 'Custom'} ({smtpStatus === 'CONNECTED' ? 'Verified' : smtpStatus})
              </span>
            </div>
          </div>

          {/* Optional Custom DKIM Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={dkimSelector}
              onChange={(e) => setDkimSelector(e.target.value)}
              placeholder="Optional DKIM selector (e.g. google, s1, selector1)"
              className="flex-1 min-w-[220px] rounded-xl border border-slate-200/80 bg-slate-50/60 focus:bg-white py-2 px-3 text-xs text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
            />
          </div>

          {/* SPF / DKIM / DMARC / MX Rows */}
          {dnsLoading ? (
            <div className="flex items-center justify-center py-8 text-xs text-slate-500 gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              Checking DNS records for {domain}...
            </div>
          ) : (
            <div className="space-y-2.5">
              {[
                { label: 'SPF', data: dnsHealth?.spf },
                { label: 'DKIM', data: dnsHealth?.dkim },
                { label: 'DMARC', data: dnsHealth?.dmarc },
                { label: 'MX', data: dnsHealth?.mx },
              ].map((item) => (
                <div
                  key={item.label}
                  className="p-3 rounded-xl border border-slate-200/70 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-900">{item.label}</span>
                      {item.label === 'DKIM' && item.data?.selector && (
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                          selector: {item.data.selector}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">{item.data?.message || 'Not checked yet.'}</p>
                    {item.data?.record && (
                      <p className="text-[10px] font-mono text-slate-600 bg-slate-50 px-2 py-1 rounded-lg mt-1.5 truncate">
                        {item.data.record}
                      </p>
                    )}
                  </div>
                  <div className="shrink-0 self-start sm:self-center">
                    <DnsStatusPill status={item.data?.status} />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Actionable Guidance */}
          {Array.isArray(dnsHealth?.guidance) && dnsHealth.guidance.length > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200/80 text-xs text-amber-900 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" /> Recommended DNS Actions
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                {dnsHealth.guidance.map((g: string, idx: number) => (
                  <li key={idx}>{g}</li>
                ))}
              </ul>
            </div>
          )}

          {/* U.S. Compliance / Business Policy Notice */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 text-[11px] text-slate-600 flex items-start gap-2">
            <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <span>
              {dnsHealth?.note || 'DNS record presence alone does not establish deliverability or legal compliance.'}{' '}
              For U.S. commercial outreach (CAN-SPAM), ensure templates include an accurate physical postal address and functional unsubscribe link.
            </span>
          </div>
        </div>
      </section>

      {/* RIGHT: Centralized Suppression List */}
      <section className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-rose-50 text-rose-600 border border-rose-100/80 flex items-center justify-center shrink-0">
              <Ban className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Suppression List</h3>
              <p className="text-xs text-slate-500">Blocked from all future campaigns ({suppressionData?.total ?? 0})</p>
            </div>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {/* Add Suppression Entry */}
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="email"
              value={newSuppressEmail}
              onChange={(e) => setNewSuppressEmail(e.target.value)}
              placeholder="recipient@domain.com"
              className="flex-1 rounded-xl border border-slate-200/80 bg-slate-50/60 focus:bg-white py-2 px-3 text-xs text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
            />
            <select
              value={newSuppressReason}
              onChange={(e) => setNewSuppressReason(e.target.value)}
              className="rounded-xl border border-slate-200/80 bg-slate-50/60 py-2 px-2.5 text-xs text-slate-800 outline-none"
            >
              <option value="manual">Manual</option>
              <option value="unsubscribe">Unsubscribe</option>
              <option value="hard_bounce">Hard Bounce</option>
              <option value="complaint">Complaint</option>
            </select>
            <button
              type="button"
              disabled={!newSuppressEmail.trim() || addSuppressionMutation.isPending}
              onClick={() => addSuppressionMutation.mutate()}
              className="inline-flex items-center justify-center gap-1 px-3.5 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-all cursor-pointer disabled:opacity-50 shrink-0"
            >
              {addSuppressionMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>Add</span>
            </button>
          </div>

          {/* Suppression Table */}
          {suppressionLoading ? (
            <div className="py-8 flex justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
            </div>
          ) : suppressedList.length === 0 ? (
            <div className="py-8 text-center rounded-xl bg-slate-50/60 border border-slate-200/70">
              <p className="text-xs font-semibold text-slate-600">No suppressed recipients</p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Hard bounces, complaints, and opt-outs are automatically added here.
              </p>
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-200/70 rounded-xl">
              {suppressedList.map((item) => (
                <div key={item._id || item.email} className="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50/60">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 truncate">{item.email}</p>
                    <p className="text-[10px] text-slate-400 capitalize">
                      Reason: {(item.reason || 'manual').replace('_', ' ')} · Source: {item.source || 'system'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeSuppressionMutation.mutate(item._id || item.email)}
                    disabled={removeSuppressionMutation.isPending}
                    className="p-1.5 rounded-full text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
                    title="Remove from suppression list"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
