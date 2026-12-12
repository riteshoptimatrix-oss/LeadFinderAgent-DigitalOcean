'use client';

import { useState, useMemo } from 'react';
import {
  HelpCircle,
  Play,
  Square,
  MapPin,
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  XCircle,
  Search,
} from 'lucide-react';
import type { CronScrapingConfig } from './SearchScrapingPreferences';
import type { CityProgressionSummary } from './ScheduledTaskMonitor';
import { cn } from '@/src/lib/utils';

interface CronOverviewProps {
  config: CronScrapingConfig;
  todayCollected: number;
  todayTotalLeads?: number;
  todayManualLeads?: number;
  lifetimeLeads: number;
  areasDiscovered: number;
  isActive: boolean;
  isRunning?: boolean;
  cityProgression?: CityProgressionSummary | null;
  onToggleActive: () => void;
  onGoToConfig: () => void;
}

function cityStatusBadgeClass(status: string) {
  switch (status) {
    case 'Completed':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'In Progress':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'Failed':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'Pending':
    default:
      return 'bg-slate-50 text-slate-600 border-slate-200';
  }
}

export default function CronOverview({
  config,
  todayCollected,
  todayTotalLeads,
  todayManualLeads,
  lifetimeLeads,
  areasDiscovered,
  isActive,
  isRunning = false,
  cityProgression,
  onToggleActive,
  onGoToConfig,
}: CronOverviewProps) {
  const [showGuide, setShowGuide] = useState(true);
  const [citySearch, setCitySearch] = useState('');
  const [cityStatusFilter, setCityStatusFilter] = useState<string>('ALL');
  const [visibleCitiesCount, setVisibleCitiesCount] = useState(20);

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

  const filteredCities = useMemo(() => {
    const all = cityProgression?.cities ?? [];
    const q = citySearch.trim().toLowerCase();
    return all.filter((item) => {
      if (cityStatusFilter !== 'ALL' && item.status !== cityStatusFilter) return false;
      if (q && !item.city.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [cityProgression?.cities, citySearch, cityStatusFilter]);

  const displayedCities = useMemo(
    () => filteredCities.slice(0, visibleCitiesCount),
    [filteredCities, visibleCitiesCount]
  );

  const cityPercent = useMemo(() => {
    const total = cityProgression?.total_cities ?? 0;
    const completed = cityProgression?.completed_cities_count ?? 0;
    return total > 0 ? Math.round((completed / total) * 100) : 0;
  }, [cityProgression?.total_cities, cityProgression?.completed_cities_count]);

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
                isRunning
                  ? 'bg-blue-500 animate-pulse'
                  : isActive
                    ? 'bg-emerald-500'
                    : 'bg-slate-300'
              )}
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <p
              className={cn(
                'text-base font-bold',
                isRunning
                  ? 'text-blue-600'
                  : isActive
                    ? 'text-emerald-600'
                    : 'text-slate-900'
              )}
            >
              {isRunning ? 'Running' : isActive ? 'Active' : 'Paused'}
            </p>
            <button
              type="button"
              onClick={onToggleActive}
              className={cn(
                'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer',
                isRunning
                  ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                  : 'bg-blue-600 hover:bg-blue-700 text-white shadow-2xs'
              )}
            >
              {isRunning ? (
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

      {/* Row 2: City-Wise Automatic Progression & Next City Indicator */}
      {cityProgression && cityProgression.total_cities > 0 && (
        <div className="bg-white border border-slate-200/80 rounded-xl p-4 shadow-[0_2px_12px_rgba(15,23,42,0.02)] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-blue-600" />
              <h3 className="text-xs font-bold text-slate-900">
                City-Wise Execution Progress
                {cityProgression.state || cityProgression.country ? (
                  <span className="font-medium text-slate-500">
                    {' '}
                    · {[cityProgression.state, cityProgression.country].filter(Boolean).join(', ')}
                  </span>
                ) : null}
              </h3>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-600">
              <span>
                {cityProgression.completed_cities_count} / {cityProgression.total_cities} Cities Completed ({cityPercent}%)
              </span>
            </div>
          </div>

          {cityProgression.workflow_completed && (
            <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                All {cityProgression.total_cities} cities and their areas in{' '}
                {[cityProgression.state, cityProgression.country].filter(Boolean).join(', ') || 'the queue'}{' '}
                have been processed successfully.
              </span>
            </div>
          )}

          {/* Next City Indicator Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-1">
              <span className="text-[10.5px] font-semibold text-slate-400 uppercase tracking-wider">
                Current City
              </span>
              <p className="text-sm font-bold text-slate-900 truncate">
                {cityProgression.current_city || 'None'}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-1">
              <span className="text-[10.5px] font-semibold text-slate-400 uppercase tracking-wider">
                Current Status
              </span>
              <div>
                {(() => {
                  const rawSt = cityProgression.current_status || 'Pending';
                  const displaySt = rawSt === 'In Progress' && !isRunning ? 'Paused' : rawSt;
                  return (
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold',
                        displaySt === 'Paused'
                          ? 'bg-amber-50 text-amber-700 border-amber-200'
                          : cityStatusBadgeClass(displaySt)
                      )}
                    >
                      {displaySt === 'In Progress' && (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      )}
                      {displaySt === 'Completed' && (
                        <CheckCircle2 className="w-3 h-3" />
                      )}
                      {displaySt === 'Failed' && (
                        <XCircle className="w-3 h-3" />
                      )}
                      {(displaySt === 'Pending' || displaySt === 'Paused') && (
                        <Clock className="w-3 h-3" />
                      )}
                      {displaySt}
                    </span>
                  );
                })()}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-1">
              <span className="text-[10.5px] font-semibold text-slate-400 uppercase tracking-wider">
                Next City
              </span>
              <p className="text-sm font-bold text-blue-700 truncate flex items-center gap-1.5">
                {cityProgression.next_city ? (
                  <>
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{cityProgression.next_city}</span>
                  </>
                ) : (
                  <span className="text-slate-500 font-semibold">None</span>
                )}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-1">
              <span className="text-[10.5px] font-semibold text-slate-400 uppercase tracking-wider">
                Completed Cities
              </span>
              <p
                className="text-xs font-semibold text-slate-700 truncate"
                title={
                  cityProgression.completed_cities.length > 0
                    ? cityProgression.completed_cities.join(', ')
                    : 'None'
                }
              >
                {cityProgression.completed_cities.length > 0
                  ? `${cityProgression.completed_cities.length} (${cityProgression.completed_cities.slice(0, 3).join(', ')}${cityProgression.completed_cities.length > 3 ? '…' : ''})`
                  : 'None'}
              </p>
            </div>
          </div>

          {/* Search & Status Filter */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={citySearch}
                onChange={(e) => {
                  setCitySearch(e.target.value);
                  setVisibleCitiesCount(20);
                }}
                placeholder="Search cities..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 focus:bg-white"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(['ALL', 'In Progress', 'Completed', 'Pending', 'Failed'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    setCityStatusFilter(st);
                    setVisibleCitiesCount(20);
                  }}
                  className={cn(
                    'px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer',
                    cityStatusFilter === st
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  )}
                >
                  {st === 'ALL' ? `All (${cityProgression.total_cities})` : st}
                </button>
              ))}
            </div>
          </div>

          {/* City-Wise Progress Table */}
          <div className="overflow-x-auto border border-slate-200/80 rounded-xl">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200/80 text-[10.5px] font-bold text-slate-500 uppercase tracking-wider">
                  <th className="py-2.5 px-3">#</th>
                  <th className="py-2.5 px-3">City Name</th>
                  <th className="py-2.5 px-3 text-right">Total Areas</th>
                  <th className="py-2.5 px-3 text-right">Completed Areas</th>
                  <th className="py-2.5 px-3 text-right">Pending Areas</th>
                  <th className="py-2.5 px-3">City Processing Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {displayedCities.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-400">
                      No cities match the selected filter.
                    </td>
                  </tr>
                ) : (
                  displayedCities.map((item) => {
                    const isCurrent =
                      cityProgression.current_city &&
                      item.city.toLowerCase() === cityProgression.current_city.toLowerCase();
                    const isNext =
                      cityProgression.next_city &&
                      item.city.toLowerCase() === cityProgression.next_city.toLowerCase();

                    return (
                      <tr
                        key={`${item.city}-${item.order}`}
                        className={cn(
                          'hover:bg-slate-50/60 transition-colors',
                          isCurrent && 'bg-blue-50/30'
                        )}
                      >
                        <td className="py-2.5 px-3 text-slate-400 font-medium tabular-nums">
                          {item.order}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900">
                          <div className="flex items-center gap-2">
                            <span>{item.city}</span>
                            {isCurrent && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 text-[10px] font-bold">
                                Current
                              </span>
                            )}
                            {isNext && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[10px] font-bold">
                                Next
                              </span>
                            )}
                          </div>
                          {item.error && (
                            <p className="text-[10.5px] text-rose-600 font-normal mt-0.5">
                              {item.error}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-700 font-medium tabular-nums">
                          {item.total_areas}
                        </td>
                        <td className="py-2.5 px-3 text-right text-emerald-700 font-semibold tabular-nums">
                          {item.completed_areas}
                        </td>
                        <td className="py-2.5 px-3 text-right text-amber-700 font-semibold tabular-nums">
                          {item.pending_areas}
                        </td>
                        <td className="py-2.5 px-3">
                          {(() => {
                            const displayItemSt =
                              item.status === 'In Progress' && !isRunning ? 'Paused' : item.status;
                            return (
                              <span
                                className={cn(
                                  'inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-semibold',
                                  displayItemSt === 'Paused'
                                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                                    : cityStatusBadgeClass(displayItemSt)
                                )}
                              >
                                {displayItemSt === 'In Progress' && (
                                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                )}
                                {displayItemSt === 'Completed' && (
                                  <CheckCircle2 className="w-2.5 h-2.5" />
                                )}
                                {displayItemSt === 'Failed' && <XCircle className="w-2.5 h-2.5" />}
                                {(displayItemSt === 'Pending' || displayItemSt === 'Paused') && (
                                  <Clock className="w-2.5 h-2.5" />
                                )}
                                {displayItemSt}
                              </span>
                            );
                          })()}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {filteredCities.length > visibleCitiesCount && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleCitiesCount((prev) => prev + 30)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Show More Cities ({filteredCities.length - visibleCitiesCount} remaining)
              </button>
            </div>
          )}
        </div>
      )}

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
