'use client';

import { useState, useMemo, useEffect, useSyncExternalStore, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Country, State, City } from 'country-state-city';
import { toast } from 'sonner';
import {
  LayoutDashboard,
  Settings2,
  CalendarClock,
  History,
  ShieldAlert,
  Loader2,
  Square,
} from 'lucide-react';
import api from '@/src/lib/axios';
import { isWorkspaceAdminRole } from '@/src/components/admin/userMeta';
import { PageHeader } from '@/src/components/common/PageHeader';
import SearchScrapingPreferences, {
  DEFAULT_CRON_CONFIG,
  EMPTY_CRON_CONFIG,
  type CronScrapingConfig,
  type SelectedLocationPayload,
} from '@/src/components/cron-leadfinder/SearchScrapingPreferences';
import CronOverview from '@/src/components/cron-leadfinder/CronOverview';
import DiscoveredAreasPanel, {
  type DiscoveredAreasData,
} from '@/src/components/cron-leadfinder/DiscoveredAreasPanel';
import ScheduledTaskMonitor, {
  type CronMonitorData,
} from '@/src/components/cron-leadfinder/ScheduledTaskMonitor';
import ExecutionHistoryPanel from '@/src/components/cron-leadfinder/ExecutionHistoryPanel';
import { cn } from '@/src/lib/utils';

type Tab = 'overview' | 'configuration' | 'scheduled' | 'history';

const TABS = [
  {
    id: 'overview',
    label: 'Overview',
    icon: LayoutDashboard,
    desc: 'Summary of automatic area-wise lead discovery & performance',
  },
  {
    id: 'configuration',
    label: 'Configuration',
    icon: Settings2,
    desc: 'Target location, niche, daily quota, and schedule settings',
  },
  {
    id: 'scheduled',
    label: 'Scheduled Task & Monitor',
    icon: CalendarClock,
    desc: 'Manage cron schedules and live area monitoring',
  },
  {
    id: 'history',
    label: 'Execution History',
    icon: History,
    desc: 'Search, filter, and inspect past scheduler & legacy runs',
  },
] as const;

const STORAGE_KEY = 'cron_leadfinder_config_v1';
const STORAGE_EVENT = 'cron-leadfinder-config-change';

let cachedRawConfig: string | null | undefined;
let cachedParsedConfig: CronScrapingConfig = DEFAULT_CRON_CONFIG;

function subscribeConfigStore(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener(STORAGE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(STORAGE_EVENT, callback);
  };
}

function getConfigSnapshot(): CronScrapingConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw !== cachedRawConfig) {
      cachedRawConfig = raw;
      cachedParsedConfig = raw
        ? { ...DEFAULT_CRON_CONFIG, ...(JSON.parse(raw) as Partial<CronScrapingConfig>) }
        : DEFAULT_CRON_CONFIG;
    }
  } catch {
    cachedParsedConfig = DEFAULT_CRON_CONFIG;
  }
  return cachedParsedConfig;
}

function getServerConfigSnapshot(): CronScrapingConfig {
  return DEFAULT_CRON_CONFIG;
}

function writeConfigToStorage(next: CronScrapingConfig) {
  try {
    const serialized = JSON.stringify(next);
    localStorage.setItem(STORAGE_KEY, serialized);
    cachedRawConfig = serialized;
    cachedParsedConfig = next;
    window.dispatchEvent(new Event(STORAGE_EVENT));
  } catch {
    // Ignore storage quota errors
  }
}

export default function CronLeadFinderPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<Tab>('overview');
  const storedConfig = useSyncExternalStore(
    subscribeConfigStore,
    getConfigSnapshot,
    getServerConfigSnapshot
  );
  const [isBusyAction, setIsBusyAction] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [discoveringCity, setDiscoveringCity] = useState<string>('');
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const backfilledQueueForRef = useRef<string | null>(null);

  // Verify user-wise access permission
  const { data: userProfile, isLoading: isProfileLoading } = useQuery({
    queryKey: ['userProfile'],
    queryFn: async () => {
      try {
        const res = await api.get('/users/me');
        return res.data;
      } catch {
        return null;
      }
    },
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 15_000,
  });

  const isAdmin = isWorkspaceAdminRole(
    userProfile?.role,
    userProfile?.is_superuser,
    userProfile?.is_platform_admin
  );

  const hasAccess = isAdmin || userProfile?.cron_leadfinder_access === true;

  // Live monitor & backend config query
  const {
    data: monitorData,
    isLoading: isMonitorLoading,
    refetch: refetchMonitor,
  } = useQuery<(CronMonitorData & { config?: Record<string, unknown> | null }) | null>({
    queryKey: ['cron-leadfinder-monitor', userProfile?.id || userProfile?.email],
    queryFn: async () => {
      try {
        const res = await api.get('/cron-leadfinder/monitor');
        return res.data?.data ?? null;
      } catch (err: unknown) {
        const status = (err as { response?: { status?: number } })?.response?.status;
        if (status === 401 || status === 403) {
          throw err;
        }
        return null;
      }
    },
    enabled: Boolean(userProfile && hasAccess),
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => {
      if (query.state.error) return false;
      return query.state.data?.is_running ? 1500 : 5000;
    },
  });

  const config: CronScrapingConfig = useMemo(() => {
    const remote = monitorData?.config;
    if (!remote) return storedConfig;
    return {
      countryCode: String(remote.country_code || storedConfig.countryCode || ''),
      stateCode: String(remote.state_code || storedConfig.stateCode || ''),
      city: String(remote.city || storedConfig.city || ''),
      keyword:
        Array.isArray(remote.keywords) && remote.keywords.length > 0
          ? remote.keywords.join(', ')
          : String(remote.keyword || storedConfig.keyword || ''),
      targetCap: String(remote.target_cap || storedConfig.targetCap || 'ALL'),
      dailyLimit: Number(remote.daily_limit || storedConfig.dailyLimit || 500),
      hour: String(remote.hour || storedConfig.hour || '12'),
      minute: String(remote.minute || storedConfig.minute || '05'),
      period: (String(remote.period || storedConfig.period || 'AM').toUpperCase() === 'PM'
        ? 'PM'
        : 'AM') as 'AM' | 'PM',
      timezone: String(remote.timezone || storedConfig.timezone || 'Asia/Kolkata (IST)'),
      selectedAreas: Array.isArray(remote.selected_areas)
        ? (remote.selected_areas as string[])
        : null,
    };
  }, [monitorData?.config, storedConfig]);

  const isActive = Boolean(monitorData?.is_active);
  const isRunning = Boolean(monitorData?.is_running);

  const persistConfigToBackend = useCallback(
    async (
      next: CronScrapingConfig,
      nextIsActive?: boolean,
      options?: { resetCityQueue?: boolean }
    ) => {
      writeConfigToStorage(next);
      const countryObj = Country.getCountryByCode(next.countryCode);
      const stateObj = State.getStateByCodeAndCountry(next.stateCode, next.countryCode);

      const rawStateCities =
        next.countryCode && next.stateCode
          ? City.getCitiesOfState(next.countryCode, next.stateCode).map((c) => c.name)
          : [];
      const seenCities = new Set<string>();
      const dedupedCities: string[] = [];
      for (const name of rawStateCities) {
        const clean = name.trim();
        const key = clean.toLowerCase();
        if (clean && !seenCities.has(key)) {
          seenCities.add(key);
          dedupedCities.push(clean);
        }
      }
      const targetCity = next.city.trim();
      let cityQueue: string[] = dedupedCities;
      if (targetCity) {
        const targetIdx = dedupedCities.findIndex(
          (c) => c.toLowerCase() === targetCity.toLowerCase()
        );
        cityQueue =
          targetIdx >= 0
            ? [...dedupedCities.slice(targetIdx), ...dedupedCities.slice(0, targetIdx)]
            : [targetCity, ...dedupedCities];
      }

      await api.put('/cron-leadfinder/config', {
        country_code: next.countryCode,
        country: countryObj?.name || next.countryCode,
        state_code: next.stateCode,
        state: stateObj?.name || next.stateCode,
        city: next.city,
        city_queue: cityQueue,
        reset_city_queue: Boolean(options?.resetCityQueue),
        keyword: next.keyword,
        target_cap: next.targetCap || 'ALL',
        daily_limit: next.dailyLimit || 500,
        hour: next.hour,
        minute: next.minute,
        period: next.period,
        timezone: next.timezone,
        selected_areas: next.selectedAreas ?? null,
        is_active: nextIsActive ?? isActive,
      });
      await refetchMonitor();
    },
    [isActive, refetchMonitor]
  );

  const handleSaveConfig = async (next: CronScrapingConfig) => {
    try {
      await persistConfigToBackend(next);
    } catch {
      toast.error('Saved locally, but failed to sync configuration to server.');
    }
  };

  const handleResetConfig = async () => {
    writeConfigToStorage(EMPTY_CRON_CONFIG);
    setActiveJobId(null);
    setDiscoveryError(null);
    queryClient.setQueryData(
      ['cron-leadfinder-areas', userProfile?.id || userProfile?.email],
      null
    );
    try {
      await api.delete('/cron-leadfinder/areas');
      await persistConfigToBackend(EMPTY_CRON_CONFIG, false, { resetCityQueue: true });
    } catch {
      // Ignore if none stored
    }
  };

  const handleToggleSchedule = async () => {
    setIsBusyAction(true);
    try {
      await persistConfigToBackend(config, !isActive);
      toast.success(!isActive ? 'Daily Auto LeadFinder enabled.' : 'Daily Auto LeadFinder paused.');
    } catch {
      toast.error('Failed to update schedule status.');
    } finally {
      setIsBusyAction(false);
    }
  };

  const handleRunNow = async () => {
    setIsBusyAction(true);
    try {
      await persistConfigToBackend(config);
      await api.post('/cron-leadfinder/run');
      toast.success('Area-wise Auto LeadFinder started!');
      await refetchMonitor();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } }; message?: string })?.response?.data
          ?.detail || 'Failed to start Auto LeadFinder.';
      toast.error(msg);
    } finally {
      setIsBusyAction(false);
    }
  };

  const [isStoppingAll, setIsStoppingAll] = useState(false);

  const handleStopNow = async () => {
    setIsBusyAction(true);
    try {
      await api.post('/cron-leadfinder/stop');
      toast.success('Stop requested for Auto LeadFinder.');
      await refetchMonitor();
    } catch {
      toast.error('Failed to stop Auto LeadFinder.');
    } finally {
      setIsBusyAction(false);
    }
  };

  const activeSearchJobsCount = Number(monitorData?.active_search_jobs_count ?? 0);
  const hasAnyActiveProcess = isRunning || activeSearchJobsCount > 0;

  const handleStopAll = async () => {
    setIsStoppingAll(true);
    setIsBusyAction(true);
    try {
      const res = await api.post('/cron-leadfinder/stop-all');
      const stoppedCount = Number(res.data?.stopped_search_jobs ?? 0);
      toast.success(
        stoppedCount > 0
          ? `Stopped Auto LeadFinder & ${stoppedCount} active search job(s).`
          : 'All running processes stopped.'
      );
      await refetchMonitor();
      queryClient.invalidateQueries({ queryKey: ['cron-leadfinder-monitor'] });
      queryClient.invalidateQueries({ queryKey: ['cron-leadfinder-config'] });
      queryClient.invalidateQueries({ queryKey: ['searchHistory'] });
      queryClient.invalidateQueries({ queryKey: ['searchJob'] });
    } catch {
      toast.error('Failed to stop all running processes.');
    } finally {
      setIsStoppingAll(false);
      setIsBusyAction(false);
    }
  };

  // Fetch user's stored discovered areas
  const { data: areasData, isLoading: isAreasLoading } = useQuery<DiscoveredAreasData | null>({
    queryKey: ['cron-leadfinder-areas', userProfile?.id || userProfile?.email],
    queryFn: async () => {
      try {
        const res = await api.get('/cron-leadfinder/areas');
        return res.data?.data ?? null;
      } catch {
        return null;
      }
    },
    enabled: Boolean(userProfile && hasAccess),
    staleTime: 30_000,
  });

  const triggerAreaDiscovery = useCallback(async (location: SelectedLocationPayload) => {
    if (!location.city.trim()) return;
    setDiscoveryError(null);
    setDiscoveringCity(location.city);
    try {
      const res = await api.post('/cron-leadfinder/discover-areas', location);
      const jobId = res.data?.job_id;
      if (!jobId) {
        throw new Error('Failed to start area discovery job.');
      }
      setActiveJobId(jobId);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } }; message?: string })?.response?.data
          ?.detail ||
        (err as { message?: string })?.message ||
        'Failed to start area discovery.';
      setDiscoveryError(msg);
      setActiveJobId(null);
      toast.error(msg);
    }
  }, []);

  const handleRetryDiscovery = useCallback(() => {
    const countryObj = Country.getCountryByCode(config.countryCode);
    const stateObj = State.getStateByCodeAndCountry(config.stateCode, config.countryCode);
    const targetCity = (config.city || discoveringCity || areasData?.city || '').trim();
    if (!targetCity) return;
    const isSameAsStored =
      Boolean(areasData?.city) &&
      areasData!.city.trim().toLowerCase() === targetCity.toLowerCase();
    triggerAreaDiscovery({
      country:
        countryObj?.name ||
        (isSameAsStored ? areasData?.country : '') ||
        config.countryCode,
      country_code: config.countryCode || (isSameAsStored ? areasData?.country_code || '' : ''),
      state:
        stateObj?.name ||
        (isSameAsStored ? areasData?.state : '') ||
        config.stateCode,
      state_code: config.stateCode || (isSameAsStored ? areasData?.state_code || '' : ''),
      city: targetCity,
    });
  }, [areasData, config.countryCode, config.stateCode, config.city, discoveringCity, triggerAreaDiscovery]);

  // Poll active area discovery job until completion
  useEffect(() => {
    if (!activeJobId) return;
    let cancelled = false;

    const poll = async () => {
      try {
        const res = await api.get(`/cron-leadfinder/discover-areas/${activeJobId}`);
        if (cancelled) return;
        const jobStatus = res.data?.status;
        if (jobStatus === 'completed') {
          const result = res.data?.data as DiscoveredAreasData | null;
          setActiveJobId(null);
          setDiscoveryError(null);
          if (result) {
            queryClient.setQueryData(
              ['cron-leadfinder-areas', userProfile?.id || userProfile?.email],
              result
            );
            toast.success(
              `Discovered ${result.total_areas || result.areas.length} areas for ${result.city}.`
            );
          }
        } else if (jobStatus === 'failed') {
          const errMsg = res.data?.error || 'Area discovery failed.';
          setActiveJobId(null);
          setDiscoveryError(errMsg);
          toast.error(errMsg);
        }
      } catch {
        if (!cancelled) {
          setActiveJobId(null);
          setDiscoveryError('Lost connection while checking area discovery status.');
        }
      }
    };

    const interval = setInterval(poll, 2500);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [activeJobId, queryClient, userProfile?.id, userProfile?.email]);

  const areasDiscovered = areasData?.areas?.length ?? 0;

  // Keep DiscoveredAreasPanel synced when backend auto-advances to the next city
  useEffect(() => {
    const remoteCity = String(monitorData?.config?.city || '').trim();
    const storedCity = String(areasData?.city || '').trim();
    if (
      remoteCity &&
      storedCity &&
      remoteCity.toLowerCase() !== storedCity.toLowerCase() &&
      !activeJobId
    ) {
      queryClient.invalidateQueries({
        queryKey: ['cron-leadfinder-areas', userProfile?.id || userProfile?.email],
      });
    }
  }, [
    monitorData?.config?.city,
    areasData?.city,
    activeJobId,
    queryClient,
    userProfile?.id,
    userProfile?.email,
  ]);

  // Backfill city_queue automatically for existing saved configs that predate multi-city progression
  useEffect(() => {
    const remote = monitorData?.config;
    if (!remote) return;
    const remoteQueue = Array.isArray(remote.city_queue) ? remote.city_queue : [];
    const key = `${config.countryCode}|${config.stateCode}|${config.city}`;
    if (
      remoteQueue.length === 0 &&
      config.countryCode &&
      config.stateCode &&
      config.city &&
      backfilledQueueForRef.current !== key
    ) {
      backfilledQueueForRef.current = key;
      persistConfigToBackend(config).catch(() => {
        // Non-fatal: will retry on next manual save
      });
    }
  }, [monitorData?.config, config, persistConfigToBackend]);

  const activeTabMeta = useMemo(
    () => TABS.find((t) => t.id === activeTab) || TABS[0],
    [activeTab]
  );
  const ActiveTabIcon = activeTabMeta.icon;

  if (isProfileLoading) {
    return (
      <div className="w-full flex flex-col items-center justify-center py-24 px-4 bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
        <Loader2 className="w-7 h-7 text-blue-600 animate-spin mb-3" />
        <p className="text-xs font-medium text-slate-500">Verifying access permissions...</p>
      </div>
    );
  }

  if (!userProfile || !hasAccess) {
    return (
      <div className="w-full flex flex-col items-center justify-center py-24 px-4 text-center bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
        <div className="w-14 h-14 rounded-2xl bg-sky-50 border border-sky-200/80 flex items-center justify-center text-sky-600 mb-4 shadow-2xs">
          <ShieldAlert className="w-7 h-7" />
        </div>
        <h2 className="text-lg font-bold text-slate-900 mb-1.5">Access Restricted</h2>
        <p className="text-xs text-slate-500 max-w-md mb-6 leading-relaxed">
          Auto LeadFinder has been disabled for your account by your administrator. Please contact your system administrator to enable access.
        </p>
        <button
          onClick={() => router.push('/dashboard')}
          className="px-5 py-2.5 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-all shadow-sm shadow-blue-600/20 active:scale-[0.98] cursor-pointer"
        >
          Return to Dashboard
        </button>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 pb-12">
      <PageHeader
        breadcrumbs={[
          { label: 'AI & Automation', href: '#' },
          { label: 'Auto LeadFinder' },
        ]}
        title="Auto LeadFinder"
        description="Automated area-wise lead discovery on a recurring schedule."
        action={
          hasAnyActiveProcess ? (
            <button
              type="button"
              onClick={handleStopAll}
              disabled={isStoppingAll}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60 shadow-sm shadow-rose-600/20 transition-all cursor-pointer"
            >
              {isStoppingAll ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Square className="w-3.5 h-3.5 fill-current" />
              )}
              <span>
                {isStoppingAll
                  ? 'Stopping All...'
                  : activeSearchJobsCount > 0
                    ? `Stop All (${activeSearchJobsCount})`
                    : 'Stop All'}
              </span>
            </button>
          ) : undefined
        }
      />

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1.5 p-1.5 bg-white rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] inline-flex overflow-x-auto w-full md:w-auto max-w-full">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isTabActive = activeTab === tab.id;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as Tab)}
              className={cn(
                'flex items-center gap-2 px-4 py-2 rounded-xl transition-all duration-200 text-xs font-semibold whitespace-nowrap cursor-pointer',
                isTabActive
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              )}
            >
              <Icon
                className={cn(
                  'w-3.5 h-3.5 transition-colors',
                  isTabActive ? 'text-white' : 'text-slate-400'
                )}
              />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Main Workspace */}
      {activeTab === 'overview' ? (
        <CronOverview
          config={config}
          todayCollected={monitorData?.today_collected ?? 0}
          todayTotalLeads={monitorData?.today_total_leads}
          todayManualLeads={monitorData?.today_manual_leads}
          lifetimeLeads={monitorData?.lifetime_leads ?? 0}
          areasDiscovered={areasDiscovered}
          isActive={isActive}
          isRunning={isRunning}
          cityProgression={monitorData?.city_progression ?? null}
          onToggleActive={isRunning ? handleStopNow : handleRunNow}
          onGoToConfig={() => setActiveTab('configuration')}
        />
      ) : activeTab === 'configuration' ? (
        <div className="space-y-5">
          <SearchScrapingPreferences
            config={config}
            onSaveConfig={handleSaveConfig}
            onResetConfig={handleResetConfig}
            onCitySelected={triggerAreaDiscovery}
          />
          <DiscoveredAreasPanel
            data={areasData ?? null}
            isLoadingInitial={isAreasLoading}
            isDiscovering={Boolean(activeJobId)}
            discoveringCity={discoveringCity}
            error={discoveryError}
            onRetry={handleRetryDiscovery}
            selectedAreas={config.selectedAreas ?? null}
            onSelectionChange={(nextAreas) =>
              handleSaveConfig({ ...config, selectedAreas: nextAreas })
            }
          />
        </div>
      ) : activeTab === 'scheduled' ? (
        <ScheduledTaskMonitor
          monitor={monitorData ?? null}
          isLoading={isMonitorLoading}
          isBusyAction={isBusyAction}
          onToggleSchedule={handleToggleSchedule}
          onRunNow={handleRunNow}
          onStopNow={handleStopNow}
          onRefresh={() => refetchMonitor()}
        />
      ) : (
        <ExecutionHistoryPanel
          monitor={monitorData ?? null}
          isLoading={isMonitorLoading}
          onRefresh={() => refetchMonitor()}
        />
      )}
    </div>
  );
}
