import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import {
  Mail,
  CheckCircle2,
  XCircle,
  Clock,
  Activity,
  Calendar,
  Eye,
  MousePointerClick,
  MessageSquareReply,
  PauseCircle,
  ArrowRight,
  Info,
  ShieldAlert,
  Ban,
  Send,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';

const RANGE_OPTIONS = [
  { label: '7D', days: 7 },
  { label: '14D', days: 14 },
  { label: '30D', days: 30 },
  { label: '90D', days: 90 },
];

export default function EmailAnalyticsDashboard({ targetUserId }: { targetUserId?: string }) {
  const queryClient = useQueryClient();
  const [days, setDays] = useState<number>(14);

  const { data: analytics, isLoading } = useQuery({
    queryKey: ['email-ai-analytics', days, targetUserId || 'self'],
    queryFn: async () => {
      const res = await api.get('/email-ai/analytics', {
        params: {
          days,
          ...(targetUserId ? { target_user_id: targetUserId } : {}),
        },
      });
      return res.data;
    },
    refetchInterval: 6000,
  });

  const { data: trackingStats } = useQuery({
    queryKey: ['email-tracking-stats', targetUserId || 'self'],
    queryFn: async () => {
      const res = await api.get('/tracking/stats', {
        params: targetUserId ? { target_user_id: targetUserId } : undefined,
      });
      return res.data;
    },
    refetchInterval: 10000,
  });

  useEffect(() => {
    const handleEmailEvent = () => {
      queryClient.invalidateQueries({ queryKey: ['email-ai-analytics'] });
      queryClient.invalidateQueries({ queryKey: ['email-tracking-stats'] });
    };
    window.addEventListener('email-ai-live-event', handleEmailEvent);
    return () => window.removeEventListener('email-ai-live-event', handleEmailEvent);
  }, [queryClient]);

  if (isLoading || !analytics) {
    return (
      <div className="animate-pulse space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="h-36 bg-slate-100 rounded-2xl border border-slate-200" />
          <div className="h-36 bg-slate-100 rounded-2xl border border-slate-200" />
          <div className="h-36 bg-slate-100 rounded-2xl border border-slate-200" />
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="h-24 bg-slate-100 rounded-2xl border border-slate-200" />
          <div className="h-24 bg-slate-100 rounded-2xl border border-slate-200" />
          <div className="h-24 bg-slate-100 rounded-2xl border border-slate-200" />
          <div className="h-24 bg-slate-100 rounded-2xl border border-slate-200" />
        </div>
        <div className="h-72 bg-slate-100 rounded-2xl border border-slate-200" />
      </div>
    );
  }

  const totalAttempted = Number(analytics.total_attempted ?? 0);
  const acceptedByProvider = Number(analytics.accepted_by_provider ?? analytics.total_sent ?? 0);
  const confirmedDelivered = Number(analytics.delivered ?? 0);
  const deliveryConfirmed = Boolean(analytics.delivery_confirmation_supported);
  const pendingCount = Number(analytics.pending ?? 0);
  const totalBounced = Number(analytics.bounced ?? 0);
  const hardBounced = Number(analytics.hard_bounced ?? 0);
  const softBounced = Number(analytics.soft_bounced ?? 0);
  const rejectedCount = Number(analytics.rejected ?? 0);
  const failedCount = Number(analytics.failed ?? 0);

  const acceptanceRate = Number(analytics.acceptance_rate ?? analytics.success_rate ?? 0);
  const deliveryRate = analytics.delivery_rate != null ? Number(analytics.delivery_rate) : null;
  const bounceRate = Number(analytics.bounce_rate ?? 0);
  const avgSendTime = Number(analytics.avg_send_time ?? 0);
  const definitions = analytics.definitions || {};
  const trends: Array<any> = Array.isArray(analytics.daily_trends) ? analytics.daily_trends : [];
  const hasTrendActivity = trends.some(
    (d) => (d.accepted || 0) + (d.delivered || 0) + (d.bounced || 0) + (d.rejected || 0) + (d.failed || 0) > 0
  );

  return (
    <div className="space-y-5">
      {/* Date Range Filter Bar */}
      <div className="bg-white border border-slate-200/70 rounded-2xl px-5 py-3.5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Deliverability &amp; Event Telemetry</h3>
          <p className="text-xs text-slate-500">
            All rates and charts reflect persisted database events for the selected {days}-day window (UTC).
          </p>
        </div>
        <div className="inline-flex items-center gap-1 bg-slate-50 p-1 rounded-full border border-slate-200/80">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.days}
              type="button"
              onClick={() => setDays(opt.days)}
              className={`px-3 py-1 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                days === opt.days
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Primary KPI Cards with Documented Denominators */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Card 1: Attempted & Accepted by Provider */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              Accepted by SMTP Relay
              <span title={definitions.acceptance_rate || 'Emails accepted by the configured SMTP server (250 OK).'}>
                <Info className="w-3.5 h-3.5 text-slate-400 cursor-help" />
              </span>
            </span>
            <div className="w-8 h-8 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center">
              <Send className="w-3.5 h-3.5" />
            </div>
          </div>
          <div>
            <div className="text-3xl font-black text-slate-900 tracking-tight">
              {acceptedByProvider.toLocaleString()}
            </div>
            <div className="mt-1.5 text-xs text-slate-500">
              Out of <span className="font-semibold text-slate-700">{totalAttempted.toLocaleString()}</span> eligible attempts ({acceptanceRate.toFixed(1)}% relay acceptance)
            </div>
          </div>
        </div>

        {/* Card 2: Confirmed Delivery Rate (never conflates SMTP acceptance with inbox delivery) */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              Confirmed Delivery Rate
              <span title={definitions.delivery_rate}>
                <Info className="w-3.5 h-3.5 text-slate-400 cursor-help" />
              </span>
            </span>
            <div className="w-8 h-8 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100/80 flex items-center justify-center">
              <CheckCircle2 className="w-3.5 h-3.5" />
            </div>
          </div>
          <div>
            {deliveryConfirmed && deliveryRate !== null ? (
              <>
                <div className="text-3xl font-black text-slate-900 tracking-tight">{deliveryRate.toFixed(1)}%</div>
                <div className="mt-1.5 text-xs text-slate-500">
                  {confirmedDelivered.toLocaleString()} confirmed / {totalAttempted.toLocaleString()} eligible attempts
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-black text-slate-800 tracking-tight">SMTP Only</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200/80">
                    Webhook Needed
                  </span>
                </div>
                <div className="mt-1.5 text-xs text-slate-500">
                  Relay acceptance ({acceptanceRate.toFixed(1)}%) confirmed; inbox delivery requires ESP webhook.
                </div>
              </>
            )}
          </div>
        </div>

        {/* Card 3: Bounce & Rejection Rate */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              Bounce Rate
              <span title={definitions.bounce_rate}>
                <Info className="w-3.5 h-3.5 text-slate-400 cursor-help" />
              </span>
            </span>
            <div className="w-8 h-8 rounded-full bg-rose-50 text-rose-600 border border-rose-100/80 flex items-center justify-center">
              <ShieldAlert className="w-3.5 h-3.5" />
            </div>
          </div>
          <div>
            <div className="text-3xl font-black text-slate-900 tracking-tight">{bounceRate.toFixed(1)}%</div>
            <div className="mt-1.5 text-xs text-slate-500">
              {totalBounced.toLocaleString()} bounced ({hardBounced} hard, {softBounced} soft) · {rejectedCount} rejected · {failedCount} failed
            </div>
          </div>
        </div>
      </div>

      {/* Granular Event Breakdown Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
        <div className="bg-white p-4 rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-1.5 text-slate-500 text-[11px] font-bold uppercase">
            <Calendar className="w-3.5 h-3.5 text-blue-500" /> Today
          </div>
          <div className="text-xl font-black text-slate-900 mt-1">{analytics.messages_sent_today ?? 0}</div>
          <div className="text-[11px] text-slate-400">Accepted today</div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-1.5 text-slate-500 text-[11px] font-bold uppercase">
            <Activity className="w-3.5 h-3.5 text-indigo-500" /> Pending
          </div>
          <div className="text-xl font-black text-slate-900 mt-1">{pendingCount}</div>
          <div className="text-[11px] text-slate-400">Queued / Sending</div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-1.5 text-rose-600 text-[11px] font-bold uppercase">
            <XCircle className="w-3.5 h-3.5" /> Bounced
          </div>
          <div className="text-xl font-black text-slate-900 mt-1">{totalBounced}</div>
          <div className="text-[11px] text-slate-400">{hardBounced} hard / {softBounced} soft</div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-1.5 text-amber-600 text-[11px] font-bold uppercase">
            <Ban className="w-3.5 h-3.5" /> Rejected
          </div>
          <div className="text-xl font-black text-slate-900 mt-1">{rejectedCount}</div>
          <div className="text-[11px] text-slate-400">Auth / policy block</div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-1.5 text-slate-600 text-[11px] font-bold uppercase">
            <ShieldAlert className="w-3.5 h-3.5 text-rose-500" /> Failed
          </div>
          <div className="text-xl font-black text-slate-900 mt-1">{failedCount}</div>
          <div className="text-[11px] text-slate-400">Network / config</div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-1.5 text-emerald-600 text-[11px] font-bold uppercase">
            <Clock className="w-3.5 h-3.5" /> Avg Pacing
          </div>
          <div className="text-xl font-black text-slate-900 mt-1">{avgSendTime.toFixed(1)}s</div>
          <div className="text-[11px] text-slate-400">Per-message duration</div>
        </div>
      </div>

      {/* Dated Event Trend Chart */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Dated Dispatch &amp; Failure Trends ({days} Days)</h3>
            <p className="text-xs text-slate-500">
              Daily breakdown of SMTP accepted, confirmed delivered, bounced, rejected, and failed events.
            </p>
          </div>
        </div>

        {hasTrendActivity ? (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trends} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickFormatter={(val: string) => val.slice(5)}
                />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #e2e8f0',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="accepted" name="Accepted" fill="#2563eb" radius={[4, 4, 0, 0]} />
                {deliveryConfirmed && (
                  <Bar dataKey="delivered" name="Delivered" fill="#10b981" radius={[4, 4, 0, 0]} />
                )}
                <Bar dataKey="bounced" name="Bounced" fill="#f43f5e" radius={[4, 4, 0, 0]} />
                <Bar dataKey="rejected" name="Rejected" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                <Bar dataKey="failed" name="Failed" fill="#64748b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="h-44 rounded-xl bg-slate-50/70 border border-slate-200/70 flex flex-col items-center justify-center text-center px-4">
            <Mail className="w-6 h-6 text-slate-400 mb-2" />
            <p className="text-xs font-bold text-slate-700">No dated email events in the last {days} days</p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Launch a campaign or expand the date range to view real dispatch telemetry.
            </p>
          </div>
        )}
      </div>

      {/* E-Mail Engagement Tracker (Live) */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
              <Mail className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-slate-900 text-sm">Recipient Engagement Tracker</h3>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Live
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">Opens (pixel estimate), link clicks, IMAP replies, and opt-outs</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('change-tab', { detail: 'tracking' }))}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white transition-all cursor-pointer shrink-0"
          >
            Open Full Email Tracking
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200/70">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 mb-1">
              <Eye className="w-4 h-4 text-emerald-600" /> Opened (Est.)
            </div>
            <div className="text-2xl font-black text-slate-900">
              {(trackingStats?.total_opened ?? analytics.opened ?? 0).toLocaleString()}
            </div>
            <div className="text-[11px] text-emerald-600 font-semibold mt-0.5">
              {trackingStats?.open_rate ?? analytics.open_rate ?? 0}% open rate
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200/70">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 mb-1">
              <MousePointerClick className="w-4 h-4 text-blue-600" /> Link Clicks
            </div>
            <div className="text-2xl font-black text-slate-900">
              {(trackingStats?.total_clicked ?? analytics.clicked ?? 0).toLocaleString()}
            </div>
            <div className="text-[11px] text-blue-600 font-semibold mt-0.5">
              {trackingStats?.click_rate ?? 0}% click rate
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200/70">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 mb-1">
              <MessageSquareReply className="w-4 h-4 text-indigo-600" /> Replies
            </div>
            <div className="text-2xl font-black text-slate-900">
              {(trackingStats?.total_replied ?? analytics.replied ?? 0).toLocaleString()}
            </div>
            <div className="text-[11px] text-indigo-600 font-semibold mt-0.5">
              {trackingStats?.reply_rate ?? analytics.reply_rate ?? 0}% reply rate
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200/70">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 mb-1">
              <PauseCircle className="w-4 h-4 text-amber-600" /> Unsubscribed / Paused
            </div>
            <div className="text-2xl font-black text-slate-900">
              {(trackingStats?.followups_paused ?? analytics.unsubscribed ?? 0).toLocaleString()}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Suppressed from follow-ups
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
