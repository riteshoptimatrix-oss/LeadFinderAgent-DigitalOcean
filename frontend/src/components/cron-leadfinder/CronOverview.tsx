'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';
import { HelpCircle, Play, Square } from 'lucide-react';
import type { CronScrapingConfig } from './SearchScrapingPreferences';
import { cn } from '@/src/lib/utils';

interface CronOverviewProps {
  config: CronScrapingConfig;
  todayCollected: number;
  todayTotalLeads?: number;
  todayManualLeads?: number;
  lifetimeLeads: number;
  areasDiscovered: number;
  isActive: boolean;
  onToggleActive: () => void;
  onGoToConfig: () => void;
}

export default function CronOverview({
  config,
  todayCollected,
  todayTotalLeads,
  todayManualLeads,
  lifetimeLeads,
  areasDiscovered,
  isActive,
  onToggleActive,
  onGoToConfig,
}: CronOverviewProps) {
  const [showGuide, setShowGuide] = useState(true);

  const dailyLimit = config.dailyLimit || 500;
  const totalToday = todayTotalLeads ?? todayCollected + (todayManualLeads ?? 0);
  const clampedTotalToday = Math.min(totalToday, dailyLimit);
  const totalProgressPercent = dailyLimit > 0 ? Math.round((clampedTotalToday / dailyLimit) * 100) : 0;
  const clampedCollected = Math.min(todayCollected, dailyLimit);
  const remaining = Math.max(0, dailyLimit - clampedCollected);
  const progressPercent = dailyLimit > 0 ? Math.round((clampedCollected / dailyLimit) * 100) : 0;

  const tzIana = useMemo(() => {
    return config.timezone.split(' ')[0] || 'UTC';
  }, [config.timezone]);

  const tzAbbr = useMemo(() => {
    const match = config.timezone.match(/\(([^)]+)\)/);
    return match ? match[1] : config.timezone;
  }, [config.timezone]);

  const nextRunLabel = useMemo(() => {
    const now = new Date();
    let year = now.getFullYear();
    let month = now.getMonth() + 1;
    let day = now.getDate();
    let curHour = now.getHours();
    let curMinute = now.getMinutes();

    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: tzIana,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(now);
      const getPart = (type: string) =>
        Number(parts.find((p) => p.type === type)?.value ?? 0);
      year = getPart('year') || year;
      month = getPart('month') || month;
      day = getPart('day') || day;
      curHour = getPart('hour') % 24;
      curMinute = getPart('minute');
    } catch {
      // Fallback to local clock if timezone is invalid
    }

    const rawHour = Number(config.hour) % 12;
    const targetHour = config.period === 'PM' ? rawHour + 12 : rawHour;
    const targetMinute = Number(config.minute);

    const hasPassedToday =
      curHour > targetHour || (curHour === targetHour && curMinute >= targetMinute);

    const runDate = new Date(Date.UTC(year, month - 1, day + (hasPassedToday ? 1 : 0)));
    const yyyy = runDate.getUTCFullYear();
    const mm = String(runDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(runDate.getUTCDate()).padStart(2, '0');
    const timeStr = `${yyyy}-${mm}-${dd} ${config.hour}:${config.minute} ${config.period} ${tzAbbr}`;
    return isActive ? `Next: ${timeStr}` : `Paused · ${timeStr}`;
  }, [config.hour, config.minute, config.period, tzAbbr, tzIana, isActive]);

  return (
    <div className="w-full space-y-4">
      {/* Row 1: 4 Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* 1. Today's Collected */}
        <div className="bg-white border border-slate-200/80 rounded-xl p-4 shadow-[0_2px_12px_rgba(15,23,42,0.02)] flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-[11.5px] font-medium text-slate-500">
              Today&apos;s Collected
            </span>
            <span className="w-2 h-2 rounded-full bg-blue-600" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1">
              <span className="text-xl font-bold text-slate-900">{totalToday}</span>
              <span className="text-xs font-medium text-slate-400">/ {dailyLimit}</span>
            </div>
            <span className="text-[11px] font-semibold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full">
              {totalProgressPercent}%
            </span>
          </div>
          <div className="space-y-1.5">
            <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-600 transition-all duration-300"
                style={{ width: `${totalProgressPercent}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Auto: <strong className="text-slate-700">{todayCollected}</strong>
              {' · '}
              Manual: <strong className="text-slate-700">{todayManualLeads ?? 0}</strong>
            </p>
          </div>
        </div>

        {/* 2. Total Lifetime Leads */}
        <div className="bg-white border border-slate-200/80 rounded-xl p-4 shadow-[0_2px_12px_rgba(15,23,42,0.02)] flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[11.5px] font-medium text-slate-500">
              Total Lifetime Leads
            </span>
            <span className="w-2 h-2 rounded-full bg-indigo-500" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-bold text-slate-900">{lifetimeLeads}</span>
            <span className="text-xs font-medium text-slate-400">leads</span>
          </div>
          <p className="text-[11px] text-slate-400">Synced with Leads directory</p>
        </div>

        {/* 3. Locality in Queue */}
        <div className="bg-white border border-slate-200/80 rounded-xl p-4 shadow-[0_2px_12px_rgba(15,23,42,0.02)] flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[11.5px] font-medium text-slate-500">
              Locality in Queue
            </span>
            <span className="w-2 h-2 rounded-full bg-amber-500" />
          </div>
          <p className="text-base font-bold text-slate-900 truncate">
            {config.city || 'Not selected'}
          </p>
          <p className="text-[11px] font-medium text-blue-600">
            {areasDiscovered} areas discovered
          </p>
        </div>

        {/* 4. Schedule Status */}
        <div className="bg-white border border-slate-200/80 rounded-xl p-4 shadow-[0_2px_12px_rgba(15,23,42,0.02)] flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between w-full">
            <span className="text-[11.5px] font-medium text-slate-500">
              Schedule Status
            </span>
            <span
              className={cn(
                'w-2 h-2 rounded-full',
                isActive ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
              )}
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <p
              className={cn(
                'text-base font-bold',
                isActive ? 'text-emerald-600' : 'text-slate-900'
              )}
            >
              {isActive ? 'Active' : 'Paused'}
            </p>
            <button
              type="button"
              onClick={onToggleActive}
              className={cn(
                'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer',
                isActive
                  ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                  : 'bg-blue-600 hover:bg-blue-700 text-white shadow-2xs'
              )}
            >
              {isActive ? (
                <>
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop Scraping</span>
                </>
              ) : (
                <>
                  <Play className="w-3 h-3 fill-current" />
                  <span>Run Scraping Now</span>
                </>
              )}
            </button>
          </div>
          <p className="text-[10.5px] text-slate-400 truncate w-full">{nextRunLabel}</p>
        </div>
      </div>

      {/* Row 2: Daily Lead Target Progress */}
      <div className="bg-white border border-slate-200/80 rounded-xl p-4 shadow-[0_2px_12px_rgba(15,23,42,0.02)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-bold text-slate-900">
              Daily Lead Target Progress
            </h3>
            <p className="text-[11.5px] text-slate-500 mt-0.5">
              <span className="font-semibold text-slate-800">
                {clampedCollected} / {dailyLimit}
              </span>{' '}
              Leads Generated ·{' '}
              <span className="font-semibold text-blue-600">{progressPercent}%</span>{' '}
              Target Completed ·{' '}
              <span className="font-semibold text-slate-700">{remaining}</span> remaining
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/dashboard/search"
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 transition-colors"
            >
              Search Campaigns
            </Link>
            <Link
              href="/dashboard/search/history"
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 transition-colors"
            >
              Search History
            </Link>
          </div>
        </div>

        <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full rounded-full bg-blue-600 transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>

      {/* Row 3: How Auto LeadFinder Works */}
      <div className="bg-white border border-slate-200/80 rounded-xl p-4 shadow-[0_2px_12px_rgba(15,23,42,0.02)] space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-blue-600" />
            <h3 className="text-xs font-bold text-slate-900">
              How Auto LeadFinder Works
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setShowGuide((prev) => !prev)}
            className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
          >
            {showGuide ? 'Hide Guide' : 'Show Guide'}
          </button>
        </div>

        {showGuide && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={onGoToConfig}
              className="text-left border border-slate-200/70 hover:border-blue-200 rounded-xl p-3 bg-slate-50/40 flex items-start gap-2.5 transition-colors cursor-pointer"
            >
              <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10.5px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                1
              </span>
              <div className="space-y-0.5">
                <h4 className="text-[11.5px] font-bold text-slate-900">
                  Set City &amp; Niche
                </h4>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Click <strong className="text-slate-700">Configure</strong> to pick your
                  target city and business keyword. Areas are discovered automatically.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={onGoToConfig}
              className="text-left border border-slate-200/70 hover:border-blue-200 rounded-xl p-3 bg-slate-50/40 flex items-start gap-2.5 transition-colors cursor-pointer"
            >
              <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10.5px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                2
              </span>
              <div className="space-y-0.5">
                <h4 className="text-[11.5px] font-bold text-slate-900">
                  Set Daily Goal &amp; Time
                </h4>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Choose how many leads/day you want and what time it should run
                  automatically in the background.
                </p>
              </div>
            </button>

            <div className="border border-slate-200/70 rounded-xl p-3 bg-slate-50/40 flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10.5px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                3
              </span>
              <div className="space-y-0.5">
                <h4 className="text-[11.5px] font-bold text-slate-900">
                  Run or Stop Anytime
                </h4>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Click <strong className="text-slate-700">Run Scraping Now</strong> to
                  start immediately, track area progress live, or click{' '}
                  <strong className="text-slate-700">Stop Scraping</strong> anytime.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
