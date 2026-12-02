'use client';

import { useQuery } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import {
  BarChart3,
  Send,
  AlertCircle,
  CheckCircle2,
  Clock,
  MessageSquare,
  ShieldCheck,
  Settings2,
  FileCheck2,
  UserCheck,
  AlertTriangle,
  ArrowRight,
  XCircle,
  Info,
} from 'lucide-react';
import { cn } from '@/src/lib/utils';

interface FailureReason {
  reason: string;
  count: number;
}

interface RecentFailure {
  campaign_name: string;
  lead_id?: string;
  status: string;
  reason: string;
  occurred_at?: string;
}

interface Analytics {
  success_rate: number;
  failure_rate: number;
  avg_send_time: number;
  total_campaigns: number;
  messages_sent_today: number;
  messages_sent_week: number;
  messages_sent_month: number;
  total_sent: number;
  total_failed: number;
  total_skipped?: number;
  total_processed?: number;
  failure_reasons?: FailureReason[];
  recent_failures?: RecentFailure[];
}

interface ConfigStatus {
  is_configured: boolean;
  connection_status?: 'not_configured' | 'invalid_credentials' | 'connected';
  verification_error?: string;
  has_access_token?: boolean;
  has_phone_number_id?: boolean;
  has_waba_id?: boolean;
  has_webhook_verify_token?: boolean;
  verified_phone?: string;
  display_name?: string;
  quality_rating?: string;
  approved_templates_count?: number;
  total_templates_count?: number;
  consented_leads_count?: number;
  opted_out_leads_count?: number;
}

interface AnalyticsDashboardProps {
  onOpenSettings?: () => void;
  onNavigateTab?: (tab: 'dashboard' | 'leads' | 'templates' | 'campaigns' | 'history') => void;
}

export default function AnalyticsDashboard({
  onOpenSettings,
  onNavigateTab,
}: AnalyticsDashboardProps) {
  const { data: config, isLoading: isConfigLoading } = useQuery<ConfigStatus>({
    queryKey: ['wa-ai-config'],
    queryFn: async () => {
      const res = await api.get('/whatsapp-ai/config');
      return res.data;
    },
  });

  const { data: analytics, isLoading: isAnalyticsLoading } = useQuery<Analytics>({
    queryKey: ['wa-ai-analytics'],
    queryFn: async () => {
      const res = await api.get('/whatsapp-ai/analytics');
      return res.data;
    },
    refetchInterval: 10000,
  });

  if (isConfigLoading || isAnalyticsLoading) {
    return (
      <div className="flex-1 animate-pulse flex flex-col gap-6">
        <div className="h-36 bg-slate-100 rounded-3xl" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="h-36 bg-slate-100 rounded-3xl" />
          <div className="h-36 bg-slate-100 rounded-3xl" />
          <div className="h-36 bg-slate-100 rounded-3xl" />
        </div>
      </div>
    );
  }

  const isConnected = Boolean(
    config?.is_configured && config?.connection_status !== 'invalid_credentials'
  );
  const isInvalidCreds = config?.connection_status === 'invalid_credentials';

  const totalSent = analytics?.total_sent || 0;
  const totalFailed = analytics?.total_failed || 0;
  const totalSkipped = analytics?.total_skipped || 0;
  const totalProcessed =
    analytics?.total_processed ?? totalSent + totalFailed + totalSkipped;
  const hasActivity = totalProcessed > 0;

  const approvedTemplates = config?.approved_templates_count ?? 0;
  const totalTemplates = config?.total_templates_count ?? 0;
  const consentedLeads = config?.consented_leads_count ?? 0;
  const optedOutLeads = config?.opted_out_leads_count ?? 0;

  const checklistSteps = [
    {
      id: 'credentials',
      step: 1,
      title: 'Connect Meta Business Cloud API',
      description: isInvalidCreds
        ? config?.verification_error ||
          'Saved credentials could not be verified with Meta Graph API.'
        : isConnected
          ? `Verified sender: ${config?.verified_phone || 'Connected'} (${config?.display_name || 'WhatsApp Business'})`
          : 'Add your permanent Meta System User Access Token and Phone Number ID.',
      done: isConnected,
      error: isInvalidCreds,
      actionLabel: isConnected ? 'Manage API' : 'Configure API',
      onAction: () => onOpenSettings?.(),
    },
    {
      id: 'waba_webhook',
      step: 2,
      title: 'Configure WABA ID & Opt-Out Webhook',
      description:
        config?.has_waba_id && config?.has_webhook_verify_token
          ? 'WABA ID and webhook verification token are set for template sync and STOP opt-outs.'
          : 'Add your WABA ID and configure the Meta webhook for delivery receipts and STOP opt-out handling.',
      done: Boolean(config?.has_waba_id && config?.has_webhook_verify_token),
      error: false,
      actionLabel: 'Webhook Setup',
      onAction: () => onOpenSettings?.(),
    },
    {
      id: 'templates',
      step: 3,
      title: 'Sync Meta-Approved Message Templates',
      description:
        approvedTemplates > 0
          ? `${approvedTemplates} Meta-approved template${approvedTemplates === 1 ? '' : 's'} ready (${totalTemplates} total).`
          : 'Outbound U.S. WhatsApp messages require Meta-approved templates. Sync approved templates from your WABA.',
      done: approvedTemplates > 0,
      error: false,
      actionLabel: 'Manage Templates',
      onAction: () => onNavigateTab?.('templates'),
    },
    {
      id: 'consent',
      step: 4,
      title: 'Verify Lead Opt-In Consent Evidence',
      description:
        consentedLeads > 0
          ? `${consentedLeads} lead${consentedLeads === 1 ? '' : 's'} with documented opt-in consent (${optedOutLeads} opted out).`
          : 'Discovered phone numbers are not eligible for messaging without documented opt-in consent.',
      done: consentedLeads > 0,
      error: false,
      actionLabel: 'Review Consent',
      onAction: () => onNavigateTab?.('leads'),
    },
  ];

  const completedSteps = checklistSteps.filter((s) => s.done).length;

  // Honest stat cards: never show "+12%", "Optimal", or "Fast" when there is zero activity
  const successRateLabel = !hasActivity
    ? 'No Activity'
    : (analytics?.success_rate || 0) >= 90
      ? 'Healthy'
      : (analytics?.success_rate || 0) >= 70
        ? 'Needs Attention'
        : 'Degraded';

  const successRateTone = !hasActivity
    ? 'text-slate-600 bg-slate-100'
    : (analytics?.success_rate || 0) >= 90
      ? 'text-emerald-700 bg-emerald-100'
      : (analytics?.success_rate || 0) >= 70
        ? 'text-amber-700 bg-amber-100'
        : 'text-red-700 bg-red-100';

  const statCards = [
    {
      title: 'Messages Sent Today',
      value: analytics?.messages_sent_today || 0,
      icon: Send,
      badge: hasActivity ? `${analytics?.total_campaigns || 0} campaigns` : 'Awaiting first send',
      badgeClass: hasActivity ? 'text-blue-700 bg-blue-100' : 'text-slate-600 bg-slate-100',
      color: 'blue',
    },
    {
      title: 'Delivery Success Rate',
      value: hasActivity ? `${(analytics?.success_rate || 0).toFixed(1)}%` : '—',
      icon: CheckCircle2,
      badge: successRateLabel,
      badgeClass: successRateTone,
      color: 'green',
    },
    {
      title: 'Avg Send Latency',
      value: hasActivity && (analytics?.avg_send_time || 0) > 0
        ? `${(analytics?.avg_send_time || 0).toFixed(1)}s`
        : '—',
      icon: Clock,
      badge: hasActivity ? 'Measured' : 'No sends yet',
      badgeClass: hasActivity ? 'text-purple-700 bg-purple-100' : 'text-slate-600 bg-slate-100',
      color: 'purple',
    },
  ];

  const weekCount = analytics?.messages_sent_week || 0;
  const monthCount = analytics?.messages_sent_month || 0;
  const maxVolume = Math.max(totalSent, monthCount, weekCount, 1);

  const failureReasons = analytics?.failure_reasons || [];
  const recentFailures = analytics?.recent_failures || [];

  return (
    <div className="flex flex-col h-full space-y-6 animate-in fade-in">
      {/* Genuine Setup & Connection State Banner + Step-by-Step Checklist */}
      {(!isConnected || completedSteps < checklistSteps.length) && (
        <div
          className={cn(
            'rounded-2xl border p-6 space-y-5',
            isInvalidCreds
              ? 'bg-red-50/50 border-red-200'
              : !isConnected
                ? 'bg-slate-50/80 border-slate-200'
                : 'bg-blue-50/40 border-blue-200/80'
          )}
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className={cn(
                  'w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border',
                  isInvalidCreds
                    ? 'bg-red-100 text-red-600 border-red-200'
                    : !isConnected
                      ? 'bg-amber-100 text-amber-700 border-amber-200'
                      : 'bg-blue-100 text-blue-600 border-blue-200'
                )}
              >
                {isInvalidCreds ? (
                  <XCircle className="w-5 h-5" />
                ) : !isConnected ? (
                  <AlertTriangle className="w-5 h-5" />
                ) : (
                  <ShieldCheck className="w-5 h-5" />
                )}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-slate-900">
                    {isInvalidCreds
                      ? 'WhatsApp Connection Failed'
                      : !isConnected
                        ? 'WhatsApp Channel Setup Required'
                        : 'WhatsApp Launch Readiness Checklist'}
                  </h2>
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700">
                    {completedSteps} of {checklistSteps.length} complete
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-1 max-w-2xl leading-relaxed">
                  {isInvalidCreds
                    ? 'Your saved Meta Cloud API credentials could not be verified. Campaign sending is disabled until valid credentials are connected.'
                    : !isConnected
                      ? 'WhatsApp outreach is currently unavailable because the Meta Cloud API is not connected yet. Complete the checklist below before launching U.S. campaigns.'
                      : 'Your Meta Cloud API is connected. Complete the remaining compliance steps (approved templates & opt-in consent) for safe U.S. outreach.'}
                </p>
              </div>
            </div>

            {!isConnected && (
              <button
                type="button"
                onClick={() => onOpenSettings?.()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-all shrink-0 cursor-pointer"
              >
                <Settings2 className="w-4 h-4" />
                <span>{isInvalidCreds ? 'Fix API Credentials' : 'Connect Meta Cloud API'}</span>
              </button>
            )}
          </div>

          {/* 4-Step Checklist Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {checklistSteps.map((item) => (
              <div
                key={item.id}
                className={cn(
                  'bg-white rounded-xl border p-4 flex items-start justify-between gap-3 transition-colors',
                  item.error
                    ? 'border-red-200'
                    : item.done
                      ? 'border-emerald-200/80'
                      : 'border-slate-200'
                )}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={cn(
                      'w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 mt-0.5',
                      item.error
                        ? 'bg-red-100 text-red-700'
                        : item.done
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-100 text-slate-600'
                    )}
                  >
                    {item.done ? <CheckCircle2 className="w-4 h-4" /> : item.step}
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900">{item.title}</div>
                    <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={item.onAction}
                  className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 whitespace-nowrap inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {item.actionLabel}
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>

          {/* U.S. Compliance Operating Model Note */}
          <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-white/80 border border-slate-200/80 text-[11px] text-slate-600">
            <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <span>
              <strong>U.S. Operating Model:</strong> Discovered phone numbers cannot be messaged automatically. Outbound WhatsApp campaigns require{' '}
              <strong>documented opt-in consent</strong> and <strong>Meta-approved templates</strong>.
            </span>
          </div>
        </div>
      )}

      {/* Honest Analytics Section: shown directly when connected, or as historical summary if past data exists */}
      {(isConnected || hasActivity) && (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-blue-600" />
                {isConnected ? 'Campaign Analytics' : 'Historical Campaign Activity'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {!hasActivity
                  ? 'Connected and ready. Metrics will populate once your first campaign sends messages.'
                  : 'Measured delivery performance across your WhatsApp Cloud API campaigns.'}
              </p>
            </div>
            {isConnected && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-medium">
                  <FileCheck2 className="w-3.5 h-3.5 text-emerald-600" />
                  {approvedTemplates} Approved Template{approvedTemplates === 1 ? '' : 's'}
                </span>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-medium">
                  <UserCheck className="w-3.5 h-3.5 text-blue-600" />
                  {consentedLeads} Opted-In Lead{consentedLeads === 1 ? '' : 's'}
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {statCards.map((stat, i) => (
              <div
                key={i}
                className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs relative overflow-hidden"
              >
                <div className="flex justify-between items-start mb-3">
                  <div
                    className={cn(
                      'p-2.5 rounded-xl',
                      stat.color === 'blue'
                        ? 'bg-blue-50 text-blue-600'
                        : stat.color === 'green'
                          ? 'bg-emerald-50 text-emerald-600'
                          : 'bg-purple-50 text-purple-600'
                    )}
                  >
                    <stat.icon className="w-5 h-5" />
                  </div>
                  <span
                    className={cn(
                      'text-[11px] font-bold px-2.5 py-1 rounded-full',
                      stat.badgeClass
                    )}
                  >
                    {stat.badge}
                  </span>
                </div>
                <div>
                  <div className="text-2xl font-bold text-slate-900 mb-0.5">{stat.value}</div>
                  <div className="text-xs font-medium text-slate-500">{stat.title}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Volume Overview (honest 0% bars when 0 msgs) */}
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
              <h3 className="text-sm font-bold text-slate-900 mb-5 flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-slate-400" />
                Volume Overview
              </h3>
              <div className="space-y-5">
                {[
                  { label: 'This Week', count: weekCount, barClass: 'bg-blue-500' },
                  { label: 'This Month', count: monthCount, barClass: 'bg-blue-400' },
                  { label: 'All Time Sent', count: totalSent, barClass: 'bg-slate-800' },
                ].map((row) => {
                  const pct = row.count > 0 ? Math.max(4, Math.round((row.count / maxVolume) * 100)) : 0;
                  return (
                    <div key={row.label}>
                      <div className="flex justify-between text-xs mb-1.5">
                        <span className="font-medium text-slate-500">{row.label}</span>
                        <span className="font-bold text-slate-900">{row.count} msgs</span>
                      </div>
                      <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                        <div
                          className={cn('h-2 rounded-full transition-all duration-500', row.barClass)}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
                {!hasActivity && (
                  <p className="text-[11px] text-slate-400 pt-1">
                    No campaign messages have been sent yet.
                  </p>
                )}
              </div>
            </div>

            {/* Delivery Health (honest neutral ring when zero activity) */}
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs flex flex-col items-center justify-between">
              <div className="w-full flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">Delivery Health</h3>
                <span className="text-[11px] font-medium text-slate-500">
                  {totalProcessed} processed
                </span>
              </div>

              <div className="relative w-40 h-40 my-4">
                <svg className="w-full h-full transform -rotate-90" viewBox="0 0 192 192">
                  <circle
                    cx="96"
                    cy="96"
                    r="76"
                    className="stroke-slate-100"
                    strokeWidth="18"
                    fill="none"
                  />
                  {hasActivity && (
                    <circle
                      cx="96"
                      cy="96"
                      r="76"
                      className="stroke-emerald-500 transition-all duration-700"
                      strokeWidth="18"
                      fill="none"
                      strokeDasharray="477"
                      strokeDashoffset={
                        477 - (477 * (analytics?.success_rate || 0)) / 100
                      }
                      strokeLinecap="round"
                    />
                  )}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3">
                  <span className="text-2xl font-bold text-slate-900">
                    {hasActivity ? `${(analytics?.success_rate || 0).toFixed(0)}%` : '—'}
                  </span>
                  <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide mt-0.5">
                    {hasActivity ? 'Delivered' : 'No Data'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 w-full pt-3 border-t border-slate-100 text-center">
                <div>
                  <div className="text-base font-bold text-emerald-600">{totalSent}</div>
                  <div className="text-[11px] font-medium text-slate-500">Sent</div>
                </div>
                <div>
                  <div className="text-base font-bold text-red-600">{totalFailed}</div>
                  <div className="text-[11px] font-medium text-slate-500">Failed</div>
                </div>
                <div>
                  <div className="text-base font-bold text-amber-600">{totalSkipped}</div>
                  <div className="text-[11px] font-medium text-slate-500">Skipped</div>
                </div>
              </div>
            </div>
          </div>

          {/* Delivery Failure Reasons Breakdown */}
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-500" />
                  Delivery Failure & Skip Reasons
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Diagnostic breakdown of why messages failed or were skipped.
                </p>
              </div>
              {failureReasons.length > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigateTab?.('history')}
                  className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                >
                  View Campaign Logs →
                </button>
              )}
            </div>

            {failureReasons.length === 0 ? (
              <div className="py-6 px-4 rounded-xl bg-slate-50 border border-slate-100 text-center text-xs text-slate-500">
                {hasActivity
                  ? 'No delivery failures or skipped recipients recorded across your campaigns.'
                  : 'No sends attempted yet. Delivery errors and skip reasons will appear here once campaigns run.'}
              </div>
            ) : (
              <div className="space-y-2.5">
                {failureReasons.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-4 px-4 py-2.5 rounded-xl bg-red-50/50 border border-red-100 text-xs"
                  >
                    <span className="font-medium text-slate-800">{item.reason}</span>
                    <span className="px-2.5 py-0.5 rounded-full bg-red-100 text-red-700 font-bold shrink-0">
                      {item.count}
                    </span>
                  </div>
                ))}
                {recentFailures.length > 0 && (
                  <div className="pt-2 text-[11px] text-slate-500">
                    Latest: <span className="font-semibold text-slate-700">{recentFailures[0].campaign_name}</span> — {recentFailures[0].reason}
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
