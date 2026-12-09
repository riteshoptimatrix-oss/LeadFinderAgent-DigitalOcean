'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { useAuthStore } from '@/src/features/auth/store';
import { isWorkspaceAdminRole } from '@/src/components/admin/userMeta';
import { toast } from 'sonner';
import { useCredits } from '@/src/hooks/useCredits';
import { useCreditPricing } from '@/src/hooks/useCreditPricing';
import CreditCostPreview from '@/src/components/credits/CreditCostPreview';

import {
  Compass,
  Play,
  RotateCcw,
  CheckCircle2,
  Clock,
  Calendar,
  MapPin,
  Sliders,
  Loader2,
  ShieldCheck,
  Check,
  TrendingUp,
  Users,
  Timer,
  Search,
  Lock,
  Tag,
  Trash2,
  AlertTriangle,
  Sparkles,
  ChevronDown,
  Pencil,
  X,
  XCircle,
  Filter,
  Square,
  HelpCircle,
  LayoutDashboard
} from 'lucide-react';
import ScheduledTasksMonitor from '@/src/components/auto-leadfinder/ScheduledTasksMonitor';
import { CascadingLocationSelector } from '@/src/components/auto-leadfinder/LocationSelector';
import TimePicker from '@/src/components/common/TimePicker';

const TARGET_EMAIL = 'kutchtourguide@gmail.com';

const NICHE_PRESETS = [
  'Real Estate',
  'Hotels & Resorts',
  'Healthcare & Doctors',
  'Restaurants & Cafes',
  'Manufacturing & B2B',
  'IT & Digital Services',
  'Education & Coaching',
  'Finance & CA',
];

export default function AutoLeadFinderPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);

  // Fetch user profile to verify role and email
  const { data: userProfile, isLoading: profileLoading } = useQuery({
    queryKey: ['userProfile'],
    queryFn: async () => {
      try {
        const res = await api.get('/users/me');
        return res.data;
      } catch {
        return null;
      }
    },
  });

  const isAdmin = isWorkspaceAdminRole(
    userProfile?.role || user?.role,
    userProfile?.is_superuser,
    userProfile?.is_platform_admin
  );

  const userEmail = (user?.email || userProfile?.email || '')?.toLowerCase();
  const userAccess = (userProfile as any)?.auto_leadfinder_access ?? (user as any)?.auto_leadfinder_access;
  const isAuthorized =
    isAdmin ||
    userAccess === true ||
    (userEmail === TARGET_EMAIL && userAccess !== false);

  // Strict route authorization check
  useEffect(() => {
    if (!profileLoading && !isAuthorized) {
      toast.error('Access restricted. Please contact your administrator.');
      router.replace('/dashboard');
    }
  }, [isAuthorized, profileLoading, router]);

  // Admin User Switcher: fetch all users who have Auto LeadFinder enabled
  const { data: usersWithAccessResponse } = useQuery({
    queryKey: ['auto-leadfinder-users-with-access'],
    queryFn: async () => {
      const res = await api.get('/auto-leadfinder/users-with-access');
      return res.data?.data || [];
    },
    enabled: isAuthorized && isAdmin,
  });

  const usersWithAccess: any[] = usersWithAccessResponse || [];

  // Active user context selection: initialized to empty, automatically synced to logged-in userEmail
  const [selectedUserEmail, setSelectedUserEmail] = useState<string>('');

  useEffect(() => {
    if (userEmail && !selectedUserEmail) {
      setSelectedUserEmail(userEmail);
    }
  }, [userEmail, selectedUserEmail]);

  // Effective email being viewed/configured: strictly defaults to logged-in user!
  const effectiveEmail = (isAdmin && selectedUserEmail ? selectedUserEmail : userEmail) || '';
  const isKutchUser = effectiveEmail.toLowerCase() === TARGET_EMAIL.toLowerCase();

  const [isDiscovering, setIsDiscovering] = useState<boolean>(false);
  const [isEditingConfig, setIsEditingConfig] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'config' | 'tasks'>('overview');
  const [hasInitializedMode, setHasInitializedMode] = useState<boolean>(false);
  const [discoveryStatusText, setDiscoveryStatusText] = useState<string>('');
  const [showQuickGuide, setShowQuickGuide] = useState<boolean>(true);

  // Settings & KPI stats query for this specific user
  const {
    data: settingsResponse,
    isLoading: loadingSettings,
    isError: settingsError,
    refetch: refetchSettings,
    isRefetching: refetchingSettings
  } = useQuery({
    queryKey: ['auto-leadfinder-settings', effectiveEmail],
    queryFn: async () => {
      const res = await api.get('/auto-leadfinder/settings', {
        params: { user_email: effectiveEmail }
      });
      return res.data?.data;
    },
    enabled: isAuthorized && !!effectiveEmail,
    refetchInterval: (query) => {
      if (isDiscovering || isEditingConfig) return false;
      return query.state.data?.is_running ? 3000 : 15000;
    },
    refetchIntervalInBackground: false,
  });

  const selectedUserAccessItem = usersWithAccess.find(
    (u) => (u?.email || '').toLowerCase() === effectiveEmail.toLowerCase()
  );
  const isEasyAdServerEnabled = Boolean(
    settingsResponse
      ? settingsResponse.easyadserver_access
      : (selectedUserAccessItem?.easyadserver_access ??
        (effectiveEmail.toLowerCase() === userEmail
          ? (userProfile?.easyadserver_access ?? (user as any)?.easyadserver_access)
          : false) ??
        false)
  );

  const [isTriggeringRun, setIsTriggeringRun] = useState<boolean>(false);
  const [isStoppingRun, setIsStoppingRun] = useState<boolean>(false);
  const [areaMonitorSearch, setAreaMonitorSearch] = useState<string>('');
  const [showAreaBreakdown, setShowAreaBreakdown] = useState<boolean>(false);
  // Local state for unified configuration form
  const [isActive, setIsActive] = useState<boolean>(true);
  const [dailyLimit, setDailyLimit] = useState<number>(500);
  const [keywordInput, setKeywordInput] = useState<string>('');
  const [country, setCountry] = useState<string>('India');
  const [countryCode, setCountryCode] = useState<string>('IN');
  const [state, setState] = useState<string>('');
  const [stateCode, setStateCode] = useState<string>('');
  const [city, setCity] = useState<string>('');
  const [scheduleTime, setScheduleTime] = useState<string>('00:00');
  const [userTimezone, setUserTimezone] = useState<string>('Asia/Kolkata');
  const [dailyResetTime, setDailyResetTime] = useState<string>('00:00');
  const [autoSendEASMode, setAutoSendEASMode] = useState<'disabled' | 'after_completion' | 'custom_time'>('disabled');
  const [autoSendEASTime, setAutoSendEASTime] = useState<string>('18:00');
  const [discoveredAreas, setDiscoveredAreas] = useState<any[]>([]);
  const [discoveredPincodes, setDiscoveredPincodes] = useState<string[]>([]);
  const [currentAreaIndex, setCurrentAreaIndex] = useState<number>(0);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const { hasEnoughCredits, refreshCredits } = useCredits();
  const { getUnitCost, isFeatureActive } = useCreditPricing();
  const autoLfUnitCost = getUnitCost('auto_leadfinder');
  const autoLfActive = isFeatureActive('auto_leadfinder');
  const hasAutoLeadCredits = hasEnoughCredits(autoLfUnitCost || 10);
  const [showAreasModal, setShowAreasModal] = useState<boolean>(false);

  // Synchronize form state with fetched settings (skip while editing or discovering)
  useEffect(() => {
    if (isDiscovering || isEditingConfig) return;
    if (settingsResponse) {
      if (!hasInitializedMode) {
        const alreadyConfigured = Boolean(settingsResponse.is_configured && settingsResponse.city);
        setIsEditingConfig(!alreadyConfigured);
        setHasInitializedMode(true);
      }
      setIsActive(settingsResponse.is_active ?? true);
      setDailyLimit(settingsResponse.daily_limit ?? 500);
      const syncedKws = Array.isArray(settingsResponse.industry_keywords) && settingsResponse.industry_keywords.length > 1
        ? settingsResponse.industry_keywords.join(', ')
        : (settingsResponse.keyword || (isKutchUser ? 'Travel Agency' : ''));
      setKeywordInput(syncedKws);
      setCountry(settingsResponse.country || 'India');
      setCountryCode(settingsResponse.country_code || 'IN');
      setState(settingsResponse.state || (isKutchUser ? 'Gujarat' : ''));
      setStateCode(settingsResponse.state_code || (isKutchUser ? 'GJ' : ''));
      setCity(settingsResponse.city || (isKutchUser ? 'Kutch district' : ''));
      setScheduleTime(settingsResponse.schedule_time || '00:00');
      setUserTimezone(settingsResponse.timezone || 'Asia/Kolkata');
      setDailyResetTime(settingsResponse.daily_reset_time || '00:00');
      const easMode = settingsResponse.auto_send_eas_mode as ('disabled' | 'after_completion' | 'custom_time' | undefined);
      if (easMode && ['disabled', 'after_completion', 'custom_time'].includes(easMode)) {
        setAutoSendEASMode(easMode);
      } else {
        setAutoSendEASMode(settingsResponse.auto_send_eas ? 'after_completion' : 'disabled');
      }
      setAutoSendEASTime(settingsResponse.auto_send_eas_time || '18:00');
      setDiscoveredAreas(settingsResponse.discovered_areas || []);
      setDiscoveredPincodes(settingsResponse.discovered_pincodes || []);
      setCurrentAreaIndex(settingsResponse.current_area_index || 0);
    } else if (!isKutchUser) {
      setKeywordInput('');
      setCity('');
      setState('');
      setStateCode('');
      setScheduleTime('00:00');
      setAutoSendEASMode('disabled');
      setAutoSendEASTime('18:00');
      setDiscoveredAreas([]);
      setDiscoveredPincodes([]);
    }
  }, [settingsResponse, isKutchUser]);

  // Clear transient form state when switching users
  useEffect(() => {
    setHasInitializedMode(false);
    setIsEditingConfig(false);
    if (!isKutchUser) {
      setKeywordInput('');
      setCity('');
      setState('');
      setDiscoveredAreas([]);
      setDiscoveredPincodes([]);
    }
  }, [effectiveEmail, isKutchUser]);

  if (profileLoading || !isAuthorized) {
    return (
      <div className="flex h-96 items-center justify-center">
        <div className="w-9 h-9 rounded-full border-3 border-blue-600 border-t-transparent animate-spin" />
      </div>
    );
  }

  const handleTriggerOptiAiDiscovery = async (
    forceRefresh: boolean = false,
    targetCityName?: string,
    targetStateName?: string,
    targetCountryName?: string
  ) => {
    const cName = (targetCityName ?? city ?? '').trim();
    const sName = (targetStateName ?? state ?? '').trim();
    const coName = (targetCountryName ?? country ?? '').trim();
    if (!coName || !sName || !cName) {
      toast.error('Please select Country, State, and City first.');
      return;
    }
    setIsDiscovering(true);
    setDiscoveryStatusText(`Launching Place API & fetching all areas for ${cName}, ${sName}, ${coName} via OptiAI...`);
    try {
      const res = await api.post(
        '/auto-leadfinder/discover-areas-gemini',
        {
          city: cName,
          state: sName,
          country: coName,
          keyword: keywordInput.trim() || undefined,
          force_refresh: forceRefresh,
          user_email: effectiveEmail,
        },
        {
          params: { user_email: effectiveEmail },
          timeout: 180000,
        }
      );
      const data = res.data?.data;
      if (data) {
        setDiscoveredAreas(data.areas || []);
        setDiscoveredPincodes([]);
        setCurrentAreaIndex(0);
        toast.success(
          `Discovered ${data.total_areas || 0} areas for ${cName} via OptiAI & scheduled city-wise!`
        );
        queryClient.invalidateQueries({ queryKey: ['auto-leadfinder-settings', effectiveEmail] });
        queryClient.invalidateQueries({ queryKey: ['scheduled-tasks-live-monitor', effectiveEmail] });
        refetchSettings();
      }
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { detail?: string } }; message?: string };
      const msg =
        errorObj?.response?.data?.detail ||
        errorObj?.message ||
        'Failed to discover areas via OptiAI.';
      toast.error(msg);
    } finally {
      setIsDiscovering(false);
      setDiscoveryStatusText('');
    }
  };

  const handleTriggerDiscovery = async (forceRefresh: boolean = false, targetCityName?: string) => {
    return handleTriggerOptiAiDiscovery(forceRefresh, targetCityName);
  };

  const handleToggleAutomation = async (newVal: boolean) => {
    const prevVal = isActive;
    setIsActive(newVal);
    try {
      await api.put(
        '/auto-leadfinder/settings',
        { is_active: newVal },
        { params: { user_email: effectiveEmail } }
      );
      toast.success(newVal ? 'Daily automation ENABLED' : 'Daily automation PAUSED / DISABLED');
      await queryClient.invalidateQueries({ queryKey: ['auto-leadfinder-settings', effectiveEmail] });
      await queryClient.invalidateQueries({ queryKey: ['scheduled-tasks-live-monitor', effectiveEmail] });
      refetchSettings();
    } catch {
      setIsActive(prevVal);
      toast.error('Failed to update automation status.');
    }
  };

  const handleSaveSettings = async () => {
    const trimmedCity = (city || '').trim();
    const parsedKeywords = (keywordInput || (isKutchUser ? 'Travel Agency' : ''))
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    const finalKeyword = parsedKeywords[0] || '';
    if (!isKutchUser && !trimmedCity) {
      toast.error('Please select a target Country, State, and City before saving.');
      return;
    }
    if (!finalKeyword) {
      toast.error('Please enter an industry keyword or niche before saving.');
      return;
    }
    setIsSaving(true);
    try {
      const payload = {
        is_configured: true,
        is_active: isActive,
        daily_limit: Math.max(Number(dailyLimit), 100),
        keyword: finalKeyword,
        industry_keywords: parsedKeywords,
        country: (country || 'India').trim(),
        country_code: countryCode || 'IN',
        state: (state || '').trim(),
        state_code: stateCode || '',
        city: (city || '').trim(),
        district: (city || '').trim(),
        schedule_time: scheduleTime || '00:00',
        timezone: userTimezone || 'Asia/Kolkata',
        daily_reset_time: dailyResetTime || '00:00',
        auto_send_eas: isEasyAdServerEnabled ? autoSendEASMode === 'after_completion' : false,
        auto_send_eas_mode: isEasyAdServerEnabled ? autoSendEASMode : 'disabled',
        auto_send_eas_time: autoSendEASTime || '18:00',
        discovered_areas: discoveredAreas,
        discovered_pincodes: discoveredPincodes,
        current_area_index: currentAreaIndex,
        assigned_user_email: effectiveEmail,
      };

      await api.put('/auto-leadfinder/settings', payload, {
        params: { user_email: effectiveEmail }
      });
      toast.success(`Auto LeadFinder configuration saved & scheduled for ${effectiveEmail}!`);

      // Invalidate both settings and live schedule monitor so upcoming schedules show immediately
      await queryClient.invalidateQueries({ queryKey: ['auto-leadfinder-settings', effectiveEmail] });
      await queryClient.invalidateQueries({ queryKey: ['scheduled-tasks-live-monitor', effectiveEmail] });
      refetchSettings();

      // If city is entered and no areas are discovered yet, discover them
      if (payload.city && discoveredAreas.length === 0) {
        await handleTriggerDiscovery(false, payload.city);
        await queryClient.invalidateQueries({ queryKey: ['scheduled-tasks-live-monitor', effectiveEmail] });
      }
      setIsEditingConfig(false);
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { detail?: string } }; message?: string };
      const msg = errorObj?.response?.data?.detail || errorObj?.message || 'Failed to update settings.';
      toast.error(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleTriggerManualRun = async () => {
    const effectiveCity = city.trim() || settingsResponse?.city || (isKutchUser ? 'Kutch district' : '');
    const effectiveKeyword = keywordInput.trim() || settingsResponse?.keyword || (isKutchUser ? 'Travel Agency' : '');
    if (!effectiveCity || !effectiveKeyword) {
      toast.error('Please enter a target city and industry keyword first.');
      return;
    }
    setIsTriggeringRun(true);
    try {
      const res = await api.post('/auto-leadfinder/run-now', null, {
        params: { user_email: effectiveEmail }
      });
      const data = res?.data;
      if (data?.target_already_met) {
        toast.info(data.message || 'Daily lead target is already completed for today.');
      } else if (data?.already_running) {
        toast.info(data.message || 'Scraping is already running.');
      } else {
        toast.success(`Lead scraping started for ${effectiveCity}!`);
      }
      setActiveTab('tasks');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['auto-leadfinder-settings', effectiveEmail] }),
        queryClient.invalidateQueries({ queryKey: ['scheduled-tasks-live-monitor', effectiveEmail] }),
        queryClient.invalidateQueries({ queryKey: ['search-jobs'] }),
        queryClient.invalidateQueries({ queryKey: ['search-history'] }),
      ]);
      refetchSettings();
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { detail?: string } }; message?: string };
      const msg = errorObj?.response?.data?.detail || errorObj?.message || 'Failed to start scraping.';
      toast.error(msg);
    } finally {
      setIsTriggeringRun(false);
      refreshCredits();
    }
  };

  const handleStopActiveRun = async () => {
    const activeRunId = settingsResponse?.active_run_id || settingsResponse?.last_run?._id || 'active';
    setIsStoppingRun(true);
    try {
      await api.post(`/auto-leadfinder/runs/${encodeURIComponent(activeRunId)}/stop`, null, {
        params: { user_email: effectiveEmail },
      });
      toast.success('Scraping stopped successfully.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['auto-leadfinder-settings', effectiveEmail] }),
        queryClient.invalidateQueries({ queryKey: ['scheduled-tasks-live-monitor', effectiveEmail] }),
        queryClient.invalidateQueries({ queryKey: ['search-jobs'] }),
        queryClient.invalidateQueries({ queryKey: ['search-history'] }),
      ]);
      refetchSettings();
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { detail?: string } }; message?: string };
      toast.error(errorObj?.response?.data?.detail || errorObj?.message || 'Failed to stop scraping.');
    } finally {
      setIsStoppingRun(false);
    }
  };

  const handleRefreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['auto-leadfinder-settings', effectiveEmail] });
    queryClient.invalidateQueries({ queryKey: ['scheduled-tasks-live-monitor', effectiveEmail] });
    refetchSettings();
  };

  const todayCollected = settingsResponse?.today_leads_collected ?? 0;
  const currentLimit = settingsResponse?.daily_limit ?? dailyLimit;
  const totalCollected = settingsResponse?.total_leads_collected ?? 0;
  const isRunning = settingsResponse?.is_running ?? false;
  const activeAreaName = settingsResponse?.current_area || '';
  const nextRunTime = settingsResponse?.next_run_ist ?? 'Tonight at 12:00 AM IST';
  const currentLocalityName = settingsResponse?.current_locality_name ?? (city || 'Target Locality');
  const totalLocalities = settingsResponse?.total_kutch_localities ?? 38;
  const displayCity = (city || '').replace(/\s+district$/i, '').trim();
  const isKeywordFixed = settingsResponse?.is_keyword_fixed === true;
  const activeKeyword = settingsResponse?.keyword || keywordInput || (isKutchUser ? 'Travel Agency' : 'Custom');

  const formattedScheduleTime = (() => {
    const [hh, mm] = (scheduleTime || '00:00').split(':').map(Number);
    const ampm = hh >= 12 ? 'PM' : 'AM';
    const h12 = hh % 12 || 12;
    const tzShort = userTimezone.includes('Kolkata') ? 'IST' : (userTimezone.split('/').pop() || userTimezone);
    return `${String(h12).padStart(2, '0')}:${String(mm || 0).padStart(2, '0')} ${ampm} ${tzShort}`;
  })();

  return (
    <div className="w-full space-y-5 pb-12 animate-in fade-in">
      {/* TOP HEADER (Matches Leads Page & Mail Sender 1:1) */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
            <Compass className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-lg lg:text-xl font-bold text-slate-900 tracking-tight">Auto LeadFinder</h1>

              {/* Admin User-Wise Selector Pill */}
              {isAdmin && (
                <div className="inline-flex items-center gap-1.5 bg-slate-50/80 hover:bg-slate-100 border border-slate-200/80 rounded-full px-3 py-1 text-xs font-semibold text-slate-700 transition-colors">
                  <Users className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <select
                    value={effectiveEmail}
                    onChange={(e) => setSelectedUserEmail(e.target.value)}
                    aria-label="Select user context"
                    className="bg-transparent text-xs font-semibold text-slate-700 focus:outline-none cursor-pointer pr-1 max-w-[200px]"
                    title="Manage Auto LeadFinder user-wise"
                  >
                    {usersWithAccess.length > 0 ? (
                      usersWithAccess.map((u: any) => (
                        <option key={u.email} value={u.email}>
                          {u.full_name} ({u.email})
                        </option>
                      ))
                    ) : (
                      <>
                        {userEmail && (
                          <option value={userEmail}>
                            {userEmail} (My Account)
                          </option>
                        )}
                        <option value={TARGET_EMAIL}>
                          Vipul Shah ({TARGET_EMAIL})
                        </option>
                      </>
                    )}
                  </select>
                </div>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {displayCity
                ? `Autonomous daily lead discovery covering areas of ${displayCity} for ${activeKeyword || 'business'} leads.`
                : 'Configure your target city and keyword to start automated daily lead discovery.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 w-full sm:w-auto justify-end shrink-0">
          {/* Automation Status Toggle Pill */}
          <button
            type="button"
            onClick={() => handleToggleAutomation(!isActive)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${isActive
              ? 'bg-emerald-50 border-emerald-200/80 text-emerald-700 hover:bg-emerald-100'
              : 'bg-amber-50 border-amber-200/80 text-amber-700 hover:bg-amber-100'
              }`}
            title={isActive ? 'Click to pause daily automation' : 'Click to enable daily automation'}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${isActive ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                }`}
            />
            <span>{isActive ? 'Automation Active' : 'Automation Paused'}</span>
          </button>

          {/* Configure / Edit Pill */}
          {!isEditingConfig || activeTab !== 'config' ? (
            <button
              type="button"
              onClick={() => {
                setActiveTab('config');
                setIsEditingConfig(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-slate-50/80 text-slate-700 hover:text-slate-900 border border-slate-200/80 hover:bg-slate-100 transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <Pencil className="w-3.5 h-3.5 text-slate-500" />
              <span>Configure</span>
            </button>
          ) : (
            settingsResponse?.is_configured && settingsResponse?.city && (
              <button
                type="button"
                onClick={() => setIsEditingConfig(false)}
                disabled={isDiscovering || isSaving}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-slate-50/80 text-slate-700 hover:text-slate-900 border border-slate-200/80 hover:bg-slate-100 transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <X className="w-3.5 h-3.5 text-slate-500" />
                <span>Cancel Edit</span>
              </button>
            )
          )}

          {/* Refresh Button */}
          <button
            type="button"
            onClick={handleRefreshAll}
            className="w-9 h-9 bg-slate-50/80 border border-slate-200/80 hover:bg-slate-100 rounded-full text-slate-600 hover:text-slate-900 transition-all flex items-center justify-center cursor-pointer shrink-0"
            title="Refresh statistics"
            aria-label="Refresh statistics"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${refetchingSettings ? 'animate-spin' : ''}`} />
          </button>

          {/* Primary Action Button / Stop Button when Running */}
          {isRunning ? (
            <div className="flex items-center gap-2 shrink-0">
              <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600" />
                <span>Scraping Active...</span>
              </span>
              <button
                type="button"
                onClick={handleStopActiveRun}
                disabled={isStoppingRun}
                title="Stop the currently running scraping job"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 shadow-sm transition-all cursor-pointer active:scale-[0.98] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isStoppingRun ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Square className="w-3 h-3 fill-current" />
                )}
                <span>{isStoppingRun ? 'Stopping...' : 'Stop Scraping'}</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleTriggerManualRun}
              disabled={isTriggeringRun || !hasAutoLeadCredits}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 shadow-sm transition-all cursor-pointer active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              {isTriggeringRun ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Starting...</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Run Scraping Now</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* SETTINGS FETCH ERROR BANNER */}
      <CreditCostPreview
        cost={autoLfUnitCost}
        isFeatureInactive={!autoLfActive}
        unitLabel={`Scheduled Auto LeadFinder (${autoLfUnitCost} ${autoLfUnitCost === 1 ? 'Credit' : 'Credits'} per execution)`}
      />
      {settingsError && (
        <div className="bg-rose-50/80 border border-rose-200 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-rose-800">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>Unable to load Auto LeadFinder configuration. Please retry.</span>
          </div>
          <button
            type="button"
            onClick={() => refetchSettings()}
            className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* 3-SECTION PILL NAVIGATION BAR */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-2.5 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold transition-all duration-150 whitespace-nowrap cursor-pointer select-none flex-none ${activeTab === 'overview'
              ? 'bg-blue-50 text-blue-700 border border-blue-200/80 ring-2 ring-blue-500/10'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 border border-transparent'
              }`}
          >
            <LayoutDashboard className={`w-3.5 h-3.5 shrink-0 ${activeTab === 'overview' ? 'text-blue-600' : 'text-slate-400'}`} />
            <span>Overview</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('config')}
            className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold transition-all duration-150 whitespace-nowrap cursor-pointer select-none flex-none ${activeTab === 'config'
              ? 'bg-blue-50 text-blue-700 border border-blue-200/80 ring-2 ring-blue-500/10'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 border border-transparent'
              }`}
          >
            <Sliders className={`w-3.5 h-3.5 shrink-0 ${activeTab === 'config' ? 'text-blue-600' : 'text-slate-400'}`} />
            <span>Configuration &amp; Scraping Activity</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('tasks')}
            className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold transition-all duration-150 whitespace-nowrap cursor-pointer select-none flex-none ${activeTab === 'tasks'
              ? 'bg-blue-50 text-blue-700 border border-blue-200/80 ring-2 ring-blue-500/10'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 border border-transparent'
              }`}
          >
            <Timer className={`w-3.5 h-3.5 shrink-0 ${activeTab === 'tasks' ? 'text-blue-600' : 'text-slate-400'}`} />
            <span>Scheduled Tasks &amp; Monitor</span>
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 ml-0.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live
            </span>
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* SECTION 1: OVERVIEW                                                       */}
      {/* ========================================================================= */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          {/* DASHBOARD SUMMARY CARDS (Matches Leads Page 1:1) */}
          <section aria-label="Auto LeadFinder summary" className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-2xs">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500 truncate">Today&apos;s Collected</span>
                <span className="w-2 h-2 rounded-full shrink-0 bg-blue-600" />
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-lg font-bold tracking-tight text-slate-900 tabular-nums">
                  {loadingSettings ? '—' : todayCollected.toLocaleString()}
                </span>
                <span className="text-xs text-slate-400 tabular-nums">/ {currentLimit}</span>
              </div>
              <div className="w-full bg-slate-100 rounded-full h-1.5 mt-2 overflow-hidden">
                <div
                  className="bg-blue-600 h-1.5 rounded-full transition-all duration-500"
                  style={{ width: `${Math.min(100, (todayCollected / (currentLimit || 1)) * 100)}%` }}
                />
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-2xs">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500 truncate">Total Lifetime Leads</span>
                <span className="w-2 h-2 rounded-full shrink-0 bg-indigo-500" />
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-lg font-bold tracking-tight text-slate-900 tabular-nums">
                  {loadingSettings ? '—' : totalCollected.toLocaleString()}
                </span>
                <span className="text-xs text-slate-400">leads</span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1 truncate">Synced with Leads directory</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-2xs">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500 truncate">Locality in Queue</span>
                <span className="w-2 h-2 rounded-full shrink-0 bg-amber-500" />
              </div>
              <div className="mt-1 text-sm font-bold text-slate-900 truncate" title={currentLocalityName}>
                {discoveredAreas.length > 0 && discoveredAreas[currentAreaIndex]?.name
                  ? discoveredAreas[currentAreaIndex].name
                  : currentLocalityName}
              </div>
              <p className="text-[11px] text-blue-600 font-medium mt-1 truncate">
                {discoveredAreas.length > 0 ? `${discoveredAreas.length} areas discovered` : `${totalLocalities} localities`}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-2xs">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500 truncate">Schedule Status</span>
                <span className={`w-2 h-2 rounded-full shrink-0 ${isActive ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'}`} />
              </div>
              <div className="mt-1 text-sm font-bold text-slate-900">
                {isActive ? 'Active (Scheduled)' : 'Paused'}
              </div>
              <p className="text-[11px] text-slate-400 mt-1 truncate">{nextRunTime}</p>
            </div>
          </section>

          {/* 500 DAILY TARGET PROGRESS & AREA-WISE EXECUTION MONITOR */}
          {(() => {
            const remainingTarget = settingsResponse?.remaining_daily_target ?? Math.max((currentLimit || 500) - todayCollected, 0);
            const pct = settingsResponse?.target_completion_pct ?? (currentLimit > 0 ? Math.min(100, Math.round((todayCollected / currentLimit) * 1000) / 10) : 0);
            const targetDone = currentLimit > 0 && todayCollected >= currentLimit;
            const areaRows: any[] = settingsResponse?.area_execution_rows || [];

            return (
              <section
                aria-label="Daily Target Progress & Area Execution Monitor"
                className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-sm font-bold text-slate-900">
                        Daily Lead Target Progress
                      </h2>
                      {targetDone ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3" />
                          Daily target completed ({todayCollected} / {currentLimit} unique leads)
                        </span>
                      ) : isRunning ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          {activeAreaName ? `Scraping: ${activeAreaName}` : 'Running Area-Wise Queue'}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      <strong className="text-slate-800">{todayCollected.toLocaleString()} / {currentLimit.toLocaleString()}</strong> Leads Generated ·{' '}
                      <strong className="text-blue-700">{pct}%</strong> Target Completed ·{' '}
                      <strong className="text-slate-700">{remainingTarget.toLocaleString()}</strong> remaining
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap shrink-0">
                    {isRunning && (
                      <button
                        type="button"
                        onClick={handleStopActiveRun}
                        disabled={isStoppingRun}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-semibold text-rose-700 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        {isStoppingRun ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Square className="w-2.5 h-2.5 fill-current" />
                        )}
                        <span>{isStoppingRun ? 'Stopping...' : 'Stop Run'}</span>
                      </button>
                    )}
                    {areaRows.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowAreaBreakdown(!showAreaBreakdown)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-blue-50 hover:bg-blue-100 border border-blue-200/80 text-xs font-semibold text-blue-700 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <span>{showAreaBreakdown ? 'Hide Areas' : `Area Progress (${areaRows.length})`}</span>
                      </button>
                    )}
                    <Link
                      href="/dashboard/campaigns"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-slate-50 hover:bg-slate-100 border border-slate-200/80 text-xs font-semibold text-slate-700 transition-colors whitespace-nowrap"
                    >
                      Search Campaigns
                    </Link>
                    <Link
                      href="/dashboard/search/history"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-slate-50 hover:bg-slate-100 border border-slate-200/80 text-xs font-semibold text-slate-700 transition-colors whitespace-nowrap"
                    >
                      Search History
                    </Link>
                  </div>
                </div>

                <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${targetDone ? 'bg-emerald-500' : 'bg-blue-600'
                      }`}
                    style={{ width: `${Math.min(100, pct)}%` }}
                  />
                </div>

                {showAreaBreakdown && areaRows.length > 0 && (() => {
                  const filteredAreaRows = areaMonitorSearch.trim()
                    ? areaRows.filter((r: any) =>
                      `${r.area || r.locality || ''} ${r.city || ''} ${r.status || ''}`
                        .toLowerCase()
                        .includes(areaMonitorSearch.trim().toLowerCase())
                    )
                    : areaRows;
                  return (
                    <div className="border border-slate-200/70 rounded-xl overflow-hidden">
                      <div className="bg-slate-50/80 px-3.5 py-2 border-b border-slate-200/70 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                            Area-Wise Execution Monitor
                          </span>
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            ({filteredAreaRows.length}{filteredAreaRows.length !== areaRows.length ? ` of ${areaRows.length}` : ''} areas)
                          </span>
                        </div>
                        <div className="relative">
                          <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="search"
                            value={areaMonitorSearch}
                            onChange={(e) => setAreaMonitorSearch(e.target.value)}
                            placeholder="Filter areas or status..."
                            aria-label="Filter areas"
                            className="w-44 sm:w-52 pl-7 pr-2.5 py-1 bg-white border border-slate-200 rounded-full text-[11px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                          />
                        </div>
                      </div>
                      <div className="max-h-56 overflow-y-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50/50 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-100 sticky top-0">
                            <tr>
                              <th className="px-3.5 py-2">Area</th>
                              <th className="px-3.5 py-2 text-right">Unique Leads</th>
                              <th className="px-3.5 py-2 text-right">Dups Excluded</th>
                              <th className="px-3.5 py-2 text-right">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {filteredAreaRows.map((row: any, rIdx: number) => {
                              const initialSt = String(row.status || 'Pending');
                              const initialLow = initialSt.toLowerCase();
                              const rawSt =
                                targetDone && !isRunning && (initialLow === 'pending' || initialLow === 'scheduled' || initialLow === 'running')
                                  ? 'Skipped (Target Reached)'
                                  : initialSt;
                              const stLow = rawSt.toLowerCase();
                              const stClass =
                                stLow === 'completed'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : stLow === 'running'
                                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                                    : stLow === 'partially completed' || stLow === 'partial'
                                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                                      : stLow === 'failed'
                                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                                        : stLow.startsWith('skipped')
                                          ? 'bg-slate-100 text-slate-500 border-slate-200'
                                          : 'bg-slate-100 text-slate-600 border-slate-200';
                              const leadsVal = row.leads_collected ?? 0;
                              const hideCounts = stLow === 'pending' || stLow.startsWith('skipped');
                              return (
                                <tr key={`${row.area || row.locality}-${rIdx}`} className="hover:bg-slate-50/60">
                                  <td className="px-3.5 py-2 font-medium text-slate-800">
                                    {row.area || row.locality || '—'}
                                    {row.city ? <span className="text-slate-400 font-normal"> · {row.city}</span> : null}
                                  </td>
                                  <td className="px-3.5 py-2 text-right font-semibold text-slate-900 tabular-nums">
                                    {hideCounts ? '—' : leadsVal}
                                  </td>
                                  <td className="px-3.5 py-2 text-right text-slate-500 tabular-nums">
                                    {hideCounts ? '—' : (row.duplicates ?? 0)}
                                  </td>
                                  <td className="px-3.5 py-2 text-right">
                                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${stClass}`}>
                                      {rawSt}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })()}
              </section>
            );
          })()}

          {/* HOW AUTO LEADFINDER WORKS GUIDE */}
          <div className="bg-white border border-slate-200/70 rounded-2xl px-4 py-3.5 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                <HelpCircle className="w-4 h-4 text-blue-600 shrink-0" />
                <span>How Auto LeadFinder Works</span>
              </div>
              <button
                type="button"
                onClick={() => setShowQuickGuide(!showQuickGuide)}
                className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 cursor-pointer"
              >
                {showQuickGuide ? 'Hide Guide' : 'Show Guide'}
              </button>
            </div>
            {showQuickGuide && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mt-3 pt-3 border-t border-slate-100">
                <div className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50/70 border border-slate-200/60">
                  <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">1</span>
                  <div className="text-[11px] leading-snug">
                    <span className="font-bold text-slate-900 block">Set City &amp; Niche</span>
                    <span className="text-slate-500">Click <strong>Configure</strong> to pick your target city and business keyword. Areas are discovered automatically.</span>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50/70 border border-slate-200/60">
                  <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">2</span>
                  <div className="text-[11px] leading-snug">
                    <span className="font-bold text-slate-900 block">Set Daily Goal &amp; Time</span>
                    <span className="text-slate-500">Choose how many leads/day you want and what time it should run automatically in the background.</span>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50/70 border border-slate-200/60">
                  <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">3</span>
                  <div className="text-[11px] leading-snug">
                    <span className="font-bold text-slate-900 block">Run or Stop Anytime</span>
                    <span className="text-slate-500">Click <strong>Run Scraping Now</strong> to start immediately, track area progress live, or click <strong>Stop Scraping</strong> anytime.</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SECTION 3: SCHEDULED TASKS MONITOR                                        */}
      {/* ========================================================================= */}
      {activeTab === 'tasks' && (
        <ScheduledTasksMonitor
          userEmail={effectiveEmail}
          isKutchUser={isKutchUser}
          onScheduleDeleted={handleRefreshAll}
        />
      )}

      {/* ========================================================================= */}
      {/* SECTION 2: CONFIGURATION & SCRAPING ACTIVITY                              */}
      {/* ========================================================================= */}
      {activeTab === 'config' && (
        <div className="space-y-5">
          {/* CONFIGURATION CARD */}
          <div className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-full bg-blue-50 border border-blue-100/80 flex items-center justify-center text-blue-600 shrink-0">
                  <Sliders className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Search &amp; Scraping Preferences</h2>
                  <p className="text-xs text-slate-500">
                    Configure your target city, search keyword, daily quota, and execution schedule.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {!isEditingConfig ? (
                  <button
                    type="button"
                    onClick={() => setIsEditingConfig(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-slate-50/80 hover:bg-slate-100 border border-slate-200/80 text-slate-700 transition-colors cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5 text-blue-600" />
                    <span>Edit Configuration</span>
                  </button>
                ) : (
                  settingsResponse?.is_configured && settingsResponse?.city && (
                    <button
                      type="button"
                      onClick={() => setIsEditingConfig(false)}
                      disabled={isDiscovering || isSaving}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Cancel Edit</span>
                    </button>
                  )
                )}
              </div>
            </div>

            {/* Saved Configuration Summary View */}
            {!isEditingConfig && settingsResponse?.is_configured ? (
              <div className={`grid grid-cols-1 sm:grid-cols-2 ${isEasyAdServerEnabled ? 'xl:grid-cols-5' : 'xl:grid-cols-4'} gap-3 pt-1`}>
                <div className="p-4 bg-slate-50/70 rounded-2xl border border-slate-200/80 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-blue-600" />
                      Target Location
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                      {discoveredAreas.length} Areas
                    </span>
                  </div>
                  <p className="text-sm font-bold text-slate-900 truncate" title={`${city}, ${state}, ${country}`}>
                    {city || displayCity || 'Not set'}
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    {[state, country].filter(Boolean).join(', ')}
                  </p>
                </div>

                <div className="p-4 bg-slate-50/70 rounded-2xl border border-slate-200/80 space-y-1.5">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                    <Search className="w-3.5 h-3.5 text-blue-600" />
                    Keyword / Niche
                  </span>
                  <p className="text-sm font-bold text-slate-900 truncate" title={keywordInput || activeKeyword}>
                    {keywordInput || activeKeyword || 'Travel Agency'}
                  </p>
                  <p className="text-xs text-slate-500">Active search query</p>
                </div>

                <div className="p-4 bg-slate-50/70 rounded-2xl border border-slate-200/80 space-y-1.5">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-blue-600" />
                    Daily Quota
                  </span>
                  <p className="text-sm font-bold text-slate-900">
                    {dailyLimit} leads / day
                  </p>
                  <p className="text-xs text-slate-500">Minimum 100 unique leads/run</p>
                </div>

                <div className="p-4 bg-slate-50/70 rounded-2xl border border-slate-200/80 space-y-1.5">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-blue-600" />
                    Schedule Time
                  </span>
                  <p className="text-sm font-bold text-slate-900">{formattedScheduleTime}</p>
                  <p className="text-xs text-slate-500 truncate">
                    {isActive ? 'Daily background schedule active' : 'Schedule currently paused'}
                  </p>
                </div>

                {isEasyAdServerEnabled && (
                  <div className="p-4 bg-slate-50/70 rounded-2xl border border-slate-200/80 space-y-1.5">
                    <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                      Auto Send to EasyAdServer
                    </span>
                    <p className="text-sm font-bold text-slate-900">
                      {autoSendEASMode === 'after_completion'
                        ? 'After Completion'
                        : autoSendEASMode === 'custom_time'
                          ? `Custom (${autoSendEASTime} IST)`
                          : 'Disabled'}
                    </p>
                    <p className="text-xs text-slate-500">
                      {autoSendEASMode !== 'disabled' ? 'Automated EAS dispatch enabled' : 'Manual EAS dispatch only'}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              /* Preferences Edit Form */
              <div className={`grid grid-cols-1 md:grid-cols-2 ${isEasyAdServerEnabled ? 'xl:grid-cols-4' : 'xl:grid-cols-3'} gap-4 items-stretch pt-1`}>
                {/* Part 1: Location Selector */}
                <div className="p-4 bg-slate-50/70 rounded-2xl border border-slate-200/80 flex flex-col justify-between space-y-4">
                  <div className="space-y-3.5">
                    <div className="flex items-center justify-between flex-wrap gap-1.5 border-b border-slate-200/70 pb-2.5">
                      <span className="text-xs font-bold text-slate-800 flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center">1</span>
                        <span className="text-sm font-bold text-slate-900">Location Selector</span>
                      </span>
                      <span className="text-[10px] font-medium text-slate-400">Cascading</span>
                    </div>

                    <CascadingLocationSelector
                      country={country}
                      countryCode={countryCode}
                      state={state}
                      stateCode={stateCode}
                      city={city}
                      disabled={isDiscovering}
                      layout="vertical"
                      onChange={(loc) => {
                        setCountry(loc.country);
                        setCountryCode(loc.countryCode);
                        setState(loc.state);
                        setStateCode(loc.stateCode);
                        setCity(loc.city);
                        if (loc.city !== city) {
                          setDiscoveredAreas([]);
                          setDiscoveredPincodes([]);
                        }
                        if (loc.country && loc.state && loc.city && loc.city.trim() && loc.city !== city) {
                          void handleTriggerOptiAiDiscovery(false, loc.city, loc.state, loc.country);
                        }
                      }}
                    />
                  </div>

                  <div className="pt-2 border-t border-slate-200/60">
                    {isDiscovering ? (
                      <div className="flex items-center gap-2 text-[11px] font-semibold text-blue-800 bg-blue-50 px-3 py-2 rounded-xl border border-blue-200 animate-pulse">
                        <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
                        <span className="truncate">
                          {discoveryStatusText || `Discovering areas for ${city} via OptiAI...`}
                        </span>
                      </div>
                    ) : city ? (
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-blue-800 bg-blue-50 px-3 py-1.5 rounded-xl border border-blue-200">
                        <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span className="truncate">{city}, {state || 'Gujarat'}, {country || 'India'}</span>
                      </div>
                    ) : (
                      <div className="text-[11px] font-medium text-slate-400 bg-slate-100/80 px-3 py-1.5 rounded-xl border border-slate-200/60">
                        Select Country, State &amp; City above
                      </div>
                    )}
                  </div>
                </div>

                {/* Part 2: What to Search */}
                <div className="p-4 bg-slate-50/70 rounded-2xl border border-slate-200/80 flex flex-col justify-between space-y-4">
                  <div className="space-y-3.5">
                    <div className="flex items-center justify-between flex-wrap gap-1.5 border-b border-slate-200/70 pb-2.5">
                      <span className="text-xs font-bold text-slate-800 flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center">2</span>
                        <span className="text-sm font-bold text-slate-900">What to Search</span>
                      </span>
                      <span className="text-[10px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200">
                        Min 100 leads
                      </span>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                          <Tag className="w-3.5 h-3.5 text-blue-600" />
                          <span>Industry Keyword / Niche</span>
                        </label>
                        {isKeywordFixed && (
                          <span className="text-[10px] font-bold text-amber-700 flex items-center gap-0.5">
                            <Lock className="w-2.5 h-2.5" /> Fixed
                          </span>
                        )}
                      </div>
                      <input
                        type="text"
                        disabled={isKeywordFixed}
                        value={isKeywordFixed ? 'Travel Agency' : keywordInput}
                        onChange={(e) => setKeywordInput(e.target.value)}
                        placeholder="e.g. Bakery &amp; Cake Shops, Doctors (comma-separated)..."
                        className={`w-full px-3 py-2 rounded-xl border text-xs font-medium transition-all outline-none ${isKeywordFixed
                          ? 'border-slate-200 bg-slate-100 text-slate-500 cursor-not-allowed'
                          : 'border-slate-200 bg-white text-slate-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500'
                          }`}
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-slate-700 block">
                        Daily Limit (Quota)
                      </label>
                      <select
                        value={dailyLimit}
                        onChange={(e) => setDailyLimit(Math.max(Number(e.target.value), 100))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
                      >
                        <option value={100}>100 leads (Minimum)</option>
                        <option value={250}>250 leads</option>
                        <option value={500}>500 leads</option>
                        <option value={1000}>1000 leads</option>
                      </select>
                    </div>

                    {!isKeywordFixed && (
                      <div className="space-y-1.5 pt-1">
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                          Quick Niches:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {NICHE_PRESETS.map((p) => (
                            <button
                              key={p}
                              type="button"
                              onClick={() => setKeywordInput(p)}
                              className={`px-2.5 py-1 rounded-full text-[10px] font-semibold border transition-all cursor-pointer ${keywordInput === p
                                ? 'bg-blue-50 border-blue-300 text-blue-700 font-bold'
                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                                }`}
                            >
                              {p}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="text-[11px] text-slate-500 bg-white px-3 py-2 rounded-xl border border-slate-200/80 leading-relaxed">
                    Every scheduled execution will scrape a minimum of <strong className="text-slate-800">100 unique leads</strong> according to your chosen quota.
                  </div>
                </div>

                {/* Part 3: Schedule Time */}
                <div className="p-4 bg-slate-50/70 rounded-2xl border border-slate-200/80 flex flex-col justify-between space-y-4">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between flex-wrap gap-1.5 border-b border-slate-200/70 pb-2.5">
                      <span className="text-xs font-bold text-slate-800 flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center">3</span>
                        <span className="text-sm font-bold text-slate-900">Schedule Time</span>
                      </span>
                      <span className="text-[10px] font-medium text-slate-500 bg-white px-2 py-0.5 rounded-full border border-slate-200">
                        Runs in background
                      </span>
                    </div>

                    <TimePicker
                      value={scheduleTime}
                      onChange={(t) => setScheduleTime(t)}
                      label="Daily Execution Time"
                      timezoneLabel={userTimezone}
                      showPresets={true}
                    />

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                          Timezone
                        </label>
                        <select
                          value={userTimezone}
                          onChange={(e) => setUserTimezone(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
                        >
                          <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                          <option value="UTC">UTC</option>
                          <option value="Asia/Dubai">Asia/Dubai (GST)</option>
                          <option value="Europe/London">Europe/London</option>
                          <option value="America/New_York">America/New_York</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                          Daily Reset Time
                        </label>
                        <input
                          type="time"
                          value={dailyResetTime}
                          onChange={(e) => setDailyResetTime(e.target.value || '00:00')}
                          className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200/70">
                    <div className="text-[11px] text-slate-500 bg-white px-3 py-2 rounded-xl border border-slate-200/80 leading-relaxed">
                      Runs automatically every day at the selected <strong className="text-slate-800">{userTimezone.includes('Kolkata') ? 'IST' : userTimezone}</strong> time in the background.
                    </div>
                  </div>
                </div>

                {/* Part 4: Auto Send to EAS */}
                {isEasyAdServerEnabled && (
                  <div className="p-4 bg-slate-50/70 rounded-2xl border border-slate-200/80 flex flex-col justify-between space-y-4">
                    <div className="space-y-3">
                      <div className="flex items-center justify-between flex-wrap gap-1.5 border-b border-slate-200/70 pb-2.5">
                        <span className="text-xs font-bold text-slate-800 flex items-center gap-2">
                          <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center">4</span>
                          <span className="text-sm font-bold text-slate-900">Auto Send to EAS</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setAutoSendEASMode(autoSendEASMode === 'disabled' ? 'after_completion' : 'disabled')}
                          className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border transition-colors cursor-pointer ${autoSendEASMode !== 'disabled'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-100'
                            }`}
                        >
                          {autoSendEASMode !== 'disabled' ? 'Enabled' : 'Disabled'}
                        </button>
                      </div>

                      <div className="space-y-2">
                        <label
                          className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-all ${autoSendEASMode === 'after_completion'
                            ? 'bg-blue-50/60 border-blue-300 ring-1 ring-blue-500/20'
                            : 'bg-white border-slate-200 hover:border-slate-300'
                            }`}
                        >
                          <input
                            type="radio"
                            name="autoSendEASMode"
                            checked={autoSendEASMode === 'after_completion'}
                            onChange={() => setAutoSendEASMode('after_completion')}
                            className="mt-0.5 text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer"
                          />
                          <div className="text-[11px] leading-snug">
                            <span className="font-bold text-slate-900 block">
                              After Auto LeadFinder Completion
                            </span>
                            <span className="text-slate-500 text-[10px] block mt-0.5">
                              Automatically runs Bulk AI Analysis on new leads, then sends eligible leads to EAS.
                            </span>
                          </div>
                        </label>

                        <label
                          className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-all ${autoSendEASMode === 'custom_time'
                            ? 'bg-blue-50/60 border-blue-300 ring-1 ring-blue-500/20'
                            : 'bg-white border-slate-200 hover:border-slate-300'
                            }`}
                        >
                          <input
                            type="radio"
                            name="autoSendEASMode"
                            checked={autoSendEASMode === 'custom_time'}
                            onChange={() => setAutoSendEASMode('custom_time')}
                            className="mt-0.5 text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer"
                          />
                          <div className="text-[11px] leading-snug">
                            <span className="font-bold text-slate-900 block">Custom Timing</span>
                            <span className="text-slate-500 text-[10px] block mt-0.5">
                              Schedule a daily custom time to send eligible leads to EAS.
                            </span>
                          </div>
                        </label>
                      </div>

                      {autoSendEASMode === 'custom_time' && (
                        <div className="pt-1">
                          <TimePicker
                            value={autoSendEASTime}
                            onChange={(t) => setAutoSendEASTime(t)}
                            label="EAS Dispatch Time"
                            showPresets={false}
                          />
                        </div>
                      )}
                    </div>

                    <div className="pt-2 border-t border-slate-200/70">
                      <p className="text-[11px] text-slate-500 bg-white px-3 py-2 rounded-xl border border-slate-200/80 leading-relaxed">
                        Eligible leads are automatically pushed to EasyAdServer without duplicates.
                      </p>
                    </div>
                  </div>
                )}

                {/* Unified Bottom Save Bar */}
                <div className="col-span-full flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
                  <p className="text-xs text-slate-500">
                    Saving updates your daily schedule and automatically discovers areas if needed.
                  </p>
                  <div className="flex items-center gap-2 shrink-0">
                    {settingsResponse?.is_configured && settingsResponse?.city && (
                      <button
                        type="button"
                        onClick={() => setIsEditingConfig(false)}
                        disabled={isDiscovering || isSaving}
                        className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        Cancel
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleSaveSettings}
                      disabled={isSaving || isDiscovering}
                      className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition-all cursor-pointer disabled:opacity-50 active:scale-[0.98]"
                    >
                      {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                      <span>{isSaving ? 'Saving...' : 'Save Configuration & Schedule'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
          {/* Discovered Areas Status Bar (Matches Leads Page & Mail Sender) */}
          <div className="bg-white border border-slate-200/70 rounded-2xl p-4 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="w-8 h-8 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
                <MapPin className="w-4 h-4" />
              </div>
              <span className="text-xs font-semibold text-slate-700">
                Active Location: <strong className="text-slate-900">{displayCity || city || 'Pending'}</strong>{state ? `, ${state}` : ''}
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 border border-blue-200/80 text-blue-700">
                {discoveredAreas.length} Discovered Areas
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => handleTriggerOptiAiDiscovery(true)}
                disabled={isDiscovering || !country || !state || !city}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-slate-50/80 hover:bg-slate-100 border border-slate-200/80 text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
                title="Force refresh areas via OptiAI"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${isDiscovering ? 'animate-spin' : ''}`} />
                <span>{isDiscovering ? 'Discovering...' : 'Re-Discover Areas'}</span>
              </button>

              {discoveredAreas.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAreasModal(!showAreasModal)}
                  className="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-blue-50 hover:bg-blue-100/80 border border-blue-200/80 text-blue-700 transition-colors cursor-pointer"
                >
                  {showAreasModal ? 'Hide Areas' : `View ${discoveredAreas.length} Areas`}
                </button>
              )}
            </div>
          </div>

          {/* Collapsible Discovered Areas Grid */}
          {showAreasModal && discoveredAreas.length > 0 && (
            <div className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-3 animate-in fade-in">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Discovered Postal Localities for {displayCity || city}
                </h3>
                <span className="text-xs text-slate-500">{discoveredAreas.length} total</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-60 overflow-y-auto pr-1">
                {discoveredAreas.map((area: any, idx: number) => {
                  const isCurrent = idx === currentAreaIndex;
                  return (
                    <div
                      key={idx}
                      className={`p-2.5 rounded-xl border text-xs flex items-center justify-between gap-1.5 ${isCurrent
                        ? 'bg-blue-50 border-blue-300 ring-1 ring-blue-500/20'
                        : 'bg-slate-50/70 border-slate-200/70'
                        }`}
                    >
                      <span className="font-semibold text-slate-800 truncate" title={area.name}>
                        {area.name}
                      </span>
                      {area.pincode && (
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          {area.pincode}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

        </div>
      )}
    </div>
  );
}
