'use client';

import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Sparkles, Calendar, ShieldCheck } from 'lucide-react';
import api from '@/src/lib/axios';
import { isWorkspaceAdminRole } from '@/src/components/admin/userMeta';
import { useCredits } from '@/src/hooks/useCredits';

function getTimeParts(totalSeconds: number) {
  const clamped = Math.max(0, totalSeconds);
  const days = Math.floor(clamped / 86400);
  const hours = Math.floor((clamped % 86400) / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  return { days, hours, mins, secs };
}

function formatExpirationDate(value?: string | null): string {
  if (!value) return '';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(dt);
}

export default function TrialStatusBanner() {
  const queryClient = useQueryClient();
  const {
    availableCredits,
    totalAllocatedCredits,
    isUnlimited,
  } = useCredits();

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
    refetchOnWindowFocus: true,
    refetchInterval: 5_000,
    staleTime: 3_000,
  });

  const isAdmin = isWorkspaceAdminRole(
    userProfile?.role,
    userProfile?.is_superuser,
    userProfile?.is_platform_admin
  );

  const isTrialActive =
    !isAdmin &&
    userProfile?.trial_status === 'trial_active' &&
    Boolean(userProfile?.trial_end_at);

  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  useEffect(() => {
    if (!isTrialActive) return;
    const initial = Number(userProfile?.trial_remaining_seconds ?? 0);
    const anchoredAt = Date.now();
    setRemainingSeconds(Math.max(0, initial));

    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - anchoredAt) / 1000);
      const next = Math.max(0, initial - elapsed);
      setRemainingSeconds(next);
      if (next === 0) {
        clearInterval(timer);
        queryClient.invalidateQueries({ queryKey: ['userProfile'] });
        window.dispatchEvent(new CustomEvent('account-locked'));
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [isTrialActive, userProfile?.trial_remaining_seconds, userProfile?.trial_end_at, queryClient]);

  if (!isTrialActive) return null;

  const isUrgent = remainingSeconds <= 86400; // <= 1 day
  const isWarning = remainingSeconds > 86400 && remainingSeconds <= 259200; // <= 3 days
  const expiresLabel = formatExpirationDate(userProfile?.trial_end_at);
  const { days, hours, mins, secs } = getTimeParts(remainingSeconds);

  const totalTrialSeconds = (() => {
    const s = userProfile?.trial_start_at ? new Date(userProfile.trial_start_at).getTime() : NaN;
    const e = userProfile?.trial_end_at ? new Date(userProfile.trial_end_at).getTime() : NaN;
    if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) {
      return Math.floor((e - s) / 1000);
    }
    return 7 * 86400;
  })();
  const timeRemainingPct = Math.max(0, Math.min(100, Math.round((remainingSeconds / totalTrialSeconds) * 100)));
  const hasCreditQuota = !isUnlimited && totalAllocatedCredits > 0;
  const creditRemainingPct = hasCreditQuota
    ? Math.max(0, Math.min(100, Math.round((availableCredits / totalAllocatedCredits) * 100)))
    : timeRemainingPct;
  const remainingPct = hasCreditQuota ? creditRemainingPct : timeRemainingPct;

  const cardTheme = isUrgent
    ? 'bg-gradient-to-r from-rose-50 via-white to-amber-50/70 border-rose-200/90'
    : isWarning
      ? 'bg-gradient-to-r from-amber-50 via-white to-orange-50/60 border-amber-200/90'
      : 'bg-gradient-to-r from-blue-50/90 via-white to-indigo-50/70 border-blue-200/80';

  const iconBoxTheme = isUrgent
    ? 'bg-gradient-to-br from-rose-500 to-rose-600 text-white shadow-sm shadow-rose-500/20'
    : isWarning
      ? 'bg-gradient-to-br from-amber-500 to-orange-500 text-white shadow-sm shadow-amber-500/20'
      : 'bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-sm shadow-blue-600/20';

  const pillTheme = isUrgent
    ? 'bg-rose-50 text-rose-700 border-rose-200/80'
    : isWarning
      ? 'bg-amber-50 text-amber-800 border-amber-200/80'
      : 'bg-blue-50 text-blue-700 border-blue-200/80';

  const timerTextTheme = isUrgent
    ? 'text-rose-700'
    : isWarning
      ? 'text-amber-800'
      : 'text-blue-700';

  const progressFillTheme = isUrgent
    ? 'bg-gradient-to-r from-rose-500 to-amber-500'
    : isWarning
      ? 'bg-gradient-to-r from-amber-500 to-orange-500'
      : 'bg-gradient-to-r from-blue-600 to-indigo-600';

  const title = isUrgent
    ? 'Trial Expiring Soon'
    : isWarning
      ? 'Free Trial Ending Soon'
      : '7-Day Free Trial Active';

  const subtitle = isUrgent
    ? 'Less than 24 hours left — connect with our team to keep uninterrupted access.'
    : isWarning
      ? 'Your trial is nearing completion. All features remain unlocked until expiration.'
      : 'Full access to all platform features is enabled for your account.';

  const timeSegments = [
    { label: 'Days', value: String(days).padStart(2, '0') },
    { label: 'Hrs', value: String(hours).padStart(2, '0') },
    { label: 'Min', value: String(mins).padStart(2, '0') },
    { label: 'Sec', value: String(secs).padStart(2, '0') },
  ];

  return (
    <div className="px-4 sm:px-6 lg:px-8 pt-4">
      <div
        className={`relative rounded-2xl border overflow-hidden shadow-[0_4px_20px_rgba(15,23,42,0.04)] ${cardTheme}`}
      >
        <div className="px-4 py-3.5 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Left: Icon + Title + Subtitle */}
          <div className="flex items-center gap-3.5 min-w-0">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${iconBoxTheme}`}>
              {isUrgent || isWarning ? (
                <AlertTriangle className="w-5 h-5" />
              ) : (
                <Sparkles className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-bold text-slate-900 tracking-tight">
                  {title}
                </span>
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${pillTheme}`}>
                  <ShieldCheck className="w-3 h-3" />
                  {hasCreditQuota
                    ? `Credits · ${availableCredits}/${totalAllocatedCredits} (${remainingPct}% left)`
                    : `Full Access · ${remainingPct}% left`}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5 truncate">{subtitle}</p>
            </div>
          </div>

          {/* Right: Segmented Digital Countdown + Expiration Pill */}
          <div className="flex flex-wrap items-center gap-3 lg:justify-end shrink-0">
            <div className="inline-flex items-center gap-1.5 bg-white/95 border border-slate-200/80 rounded-xl px-2.5 py-1.5 shadow-2xs">
              {timeSegments.map((seg, idx) => (
                <React.Fragment key={seg.label}>
                  <div className="flex flex-col items-center min-w-[34px]">
                    <span className={`text-sm font-extrabold leading-none tabular-nums ${timerTextTheme}`}>
                      {seg.value}
                    </span>
                    <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 mt-0.5">
                      {seg.label}
                    </span>
                  </div>
                  {idx < timeSegments.length - 1 && (
                    <span className="text-slate-300 font-bold text-xs pb-2">:</span>
                  )}
                </React.Fragment>
              ))}
            </div>

            {expiresLabel && (
              <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/95 border border-slate-200/80 text-xs text-slate-600 tabular-nums shadow-2xs">
                <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>
                  Ends <strong className="text-slate-900 font-semibold">{expiresLabel}</strong>
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Sleek Full-Width Bottom Progress Bar */}
        <div className="w-full h-1 bg-slate-200/60">
          <div
            className={`h-full transition-all duration-500 ${progressFillTheme}`}
            style={{ width: `${remainingPct}%` }}
          />
        </div>
      </div>
    </div>
  );
}
