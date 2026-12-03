'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { useAuthStore } from '@/src/features/auth/store';
import { toast } from 'sonner';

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
  Filter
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

  const isAdmin =
    user?.role?.toLowerCase() === 'admin' ||
    userProfile?.role?.toLowerCase() === 'admin' ||
    userProfile?.is_superuser === true;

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
  const effectiveEmail = (isAdmin && selectedUserEmail ? selectedUserEmail : userEmail) || userEmail || TARGET_EMAIL;
  const isKutchUser = effectiveEmail.toLowerCase() === TARGET_EMAIL.toLowerCase();

  const [isDiscovering, setIsDiscovering] = useState<boolean>(false);
  const [isEditingConfig, setIsEditingConfig] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'tasks'>('overview');
  const [hasInitializedMode, setHasInitializedMode] = useState<boolean>(false);
  const [discoveryStatusText, setDiscoveryStatusText] = useState<string>('');
  const [optiAiRawResponse, setOptiAiRawResponse] = useState<string>('');
  const [showRawResponseModal, setShowRawResponseModal] = useState<boolean>(false);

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

  // Run history query for this specific user
  const {
    data: historyResponse,
    isLoading: loadingHistory,
    isError: historyError,
    refetch: refetchHistory,
    isRefetching: refetchingHistory
  } = useQuery({
    queryKey: ['auto-leadfinder-history', effectiveEmail],
    queryFn: async () => {
      const res = await api.get('/auto-leadfinder/history', {
        params: { user_email: effectiveEmail, limit: 25 }
      });
      return res.data?.data || [];
    },
    enabled: isAuthorized && !!effectiveEmail && activeTab === 'overview',
    refetchInterval: (isDiscovering || isEditingConfig || activeTab !== 'overview') ? false : 15000,
    refetchIntervalInBackground: false,
  });

  // Local state for unified configuration form
  const [isActive, setIsActive] = useState<boolean>(true);
  const [dailyLimit, setDailyLimit] = useState<number>(100);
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
  const [isTriggeringRun, setIsTriggeringRun] = useState<boolean>(false);
  const [showCatalog, setShowCatalog] = useState<boolean>(false);
  const [showAreasModal, setShowAreasModal] = useState<boolean>(false);
  const [showDeleteModal, setShowDeleteModal] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [historySearch, setHistorySearch] = useState<string>('');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'ALL' | 'COMPLETED' | 'RUNNING' | 'FAILED'>('ALL');
  const [historyTriggerFilter, setHistoryTriggerFilter] = useState<'ALL' | 'SCHEDULED' | 'MANUAL'>('ALL');
  const deleteDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = deleteDialogRef.current;
    if (!dialog) return;
    if (showDeleteModal && !dialog.open) {
      dialog.showModal();
    } else if (!showDeleteModal && dialog.open) {
      dialog.close();
    }
  }, [showDeleteModal]);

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
      setOptiAiRawResponse(settingsResponse.gemini_raw_response || '');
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
    setDiscoveryStatusText(`Launching browser & fetching all areas for ${cName}, ${sName}, ${coName} via Place API...`);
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
        setOptiAiRawResponse(data.raw_response || '');
        toast.success(
          `Discovered ${data.total_areas || 0} areas for ${cName} via Place API & scheduled city-wise!`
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
        'Failed to discover areas via Place API.';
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
        daily_limit: Math.max(Number(dailyLimit), 50),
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
      await queryClient.invalidateQueries({ queryKey: ['auto-leadfinder-history', effectiveEmail] });
      refetchSettings();
      refetchHistory();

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
        queryClient.invalidateQueries({ queryKey: ['auto-leadfinder-history', effectiveEmail] }),
        queryClient.invalidateQueries({ queryKey: ['search-jobs'] }),
        queryClient.invalidateQueries({ queryKey: ['search-history'] }),
      ]);
      refetchSettings();
      refetchHistory();
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { detail?: string } }; message?: string };
      const msg = errorObj?.response?.data?.detail || errorObj?.message || 'Failed to start scraping.';
      toast.error(msg);
    } finally {
      setIsTriggeringRun(false);
    }
  };

  const handleDeleteAllSchedules = async () => {
    setIsDeleting(true);
    try {
      await api.delete('/auto-leadfinder/schedules', {
        params: { user_email: effectiveEmail }
      });
      toast.success(`All schedules and execution logs for ${effectiveEmail} have been deleted.`);
      setShowDeleteModal(false);
      await queryClient.invalidateQueries({ queryKey: ['auto-leadfinder-settings', effectiveEmail] });
      await queryClient.invalidateQueries({ queryKey: ['scheduled-tasks-live-monitor', effectiveEmail] });
      await queryClient.invalidateQueries({ queryKey: ['auto-leadfinder-history', effectiveEmail] });
      refetchSettings();
      refetchHistory();
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { detail?: string } }; message?: string };
      const msg = errorObj?.response?.data?.detail || errorObj?.message || 'Failed to delete schedules.';
      toast.error(msg);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleRefreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['auto-leadfinder-settings', effectiveEmail] });
    queryClient.invalidateQueries({ queryKey: ['scheduled-tasks-live-monitor', effectiveEmail] });
    queryClient.invalidateQueries({ queryKey: ['auto-leadfinder-history', effectiveEmail] });
    refetchSettings();
    refetchHistory();
  };

  const todayCollected = settingsResponse?.today_leads_collected ?? 0;
  const currentLimit = settingsResponse?.daily_limit ?? dailyLimit;
  const totalCollected = settingsResponse?.total_leads_collected ?? 0;
  const isRunning = settingsResponse?.is_running ?? false;
  const nextRunTime = settingsResponse?.next_run_ist ?? 'Tonight at 12:00 AM IST';
  const currentLocalityName = settingsResponse?.current_locality_name ?? (city || 'Target Locality');
  const currentLocalityIndex = settingsResponse?.current_locality_index ?? 0;
  const totalLocalities = settingsResponse?.total_kutch_localities ?? 38;
  const kutchCatalog = settingsResponse?.kutch_localities_catalog ?? [];
  const displayCity = (city || '').replace(/\s+district$/i, '').trim();
  const isKeywordFixed = settingsResponse?.is_keyword_fixed === true;
  const activeKeyword = settingsResponse?.keyword || keywordInput || (isKutchUser ? 'Travel Agency' : 'Custom');

  const filteredHistory = (historyResponse || []).filter((run: any) => {
    if (historyStatusFilter !== 'ALL' && run.status !== historyStatusFilter) return false;
    if (historyTriggerFilter !== 'ALL') {
      const trigger = run.trigger_type === 'SCHEDULED' ? 'SCHEDULED' : 'MANUAL';
      if (trigger !== historyTriggerFilter) return false;
    }
    if (historySearch.trim()) {
      const q = historySearch.toLowerCase();
      const locText = (run.localities_processed || [])
        .map((l: any) => `${l.locality || ''} ${l.city || ''}`)
        .join(' ')
        .toLowerCase();
      const statusText = (run.status || '').toLowerCase();
      if (!locText.includes(q) && !statusText.includes(q)) return false;
    }
    return true;
  });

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

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
          {/* Automation Status Toggle Pill */}
          <button
            type="button"
            onClick={() => handleToggleAutomation(!isActive)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs font-semibold transition-all cursor-pointer ${
              isActive
                ? 'bg-emerald-50 border-emerald-200/80 text-emerald-700 hover:bg-emerald-100'
                : 'bg-amber-50 border-amber-200/80 text-amber-700 hover:bg-amber-100'
            }`}
            title={isActive ? 'Click to pause daily automation' : 'Click to enable daily automation'}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isActive ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
              }`}
            />
            <span>{isActive ? 'Automation Active' : 'Automation Paused'}</span>
          </button>

          {/* Configure / Edit Pill */}
          {!isEditingConfig ? (
            <button
              type="button"
              onClick={() => setIsEditingConfig(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-slate-50/80 text-slate-700 hover:text-slate-900 border border-slate-200/80 hover:bg-slate-100 transition-all cursor-pointer"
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
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-slate-50/80 text-slate-700 hover:text-slate-900 border border-slate-200/80 hover:bg-slate-100 transition-all cursor-pointer disabled:opacity-50"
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
            className="w-9 h-9 bg-slate-50/80 border border-slate-200/80 hover:bg-slate-100 rounded-full text-slate-600 hover:text-slate-900 transition-all flex items-center justify-center cursor-pointer"
            title="Refresh statistics"
            aria-label="Refresh statistics"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${refetchingSettings || refetchingHistory ? 'animate-spin' : ''}`} />
          </button>

          {/* Primary Action Button */}
          <button
            type="button"
            onClick={handleTriggerManualRun}
            disabled={isTriggeringRun || isRunning}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold text-white shadow-sm transition-all cursor-pointer active:scale-[0.98] ${
              isRunning
                ? 'bg-amber-600 hover:bg-amber-700'
                : 'bg-blue-600 hover:bg-blue-700 disabled:opacity-50'
            }`}
          >
            {isTriggeringRun || isRunning ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Scraping Active...</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Run Scraping Now</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* SETTINGS FETCH ERROR BANNER */}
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
        const areasScheduled = settingsResponse?.areas_scheduled ?? areaRows.length;
        const areasCompleted = settingsResponse?.areas_completed ?? 0;
        const areasRunning = settingsResponse?.areas_running ?? 0;
        const areasRemaining = settingsResponse?.areas_remaining ?? 0;
        const dupsExcluded = settingsResponse?.duplicates_excluded_today ?? 0;
        const areasFailed = settingsResponse?.areas_failed ?? 0;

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
                      Running Area-Wise Queue
                    </span>
                  ) : null}
                </div>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  <strong className="text-slate-800">{todayCollected.toLocaleString()} / {currentLimit.toLocaleString()}</strong> Leads Generated ·{' '}
                  <strong className="text-blue-700">{pct}%</strong> Target Completed ·{' '}
                  <strong className="text-slate-700">{remainingTarget.toLocaleString()}</strong> remaining
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <a
                  href="/dashboard/campaigns"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-slate-50 hover:bg-slate-100 border border-slate-200/80 text-xs font-semibold text-slate-700 transition-colors"
                >
                  Search Campaigns
                </a>
                <a
                  href="/dashboard/search/history"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-slate-50 hover:bg-slate-100 border border-slate-200/80 text-xs font-semibold text-slate-700 transition-colors"
                >
                  Search History
                </a>
              </div>
            </div>

            <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  targetDone ? 'bg-emerald-500' : 'bg-blue-600'
                }`}
                style={{ width: `${Math.min(100, pct)}%` }}
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
              <div className="rounded-xl bg-slate-50/80 border border-slate-200/60 px-3 py-2">
                <span className="text-[10px] font-semibold text-slate-500 uppercase">Areas Scheduled</span>
                <p className="text-sm font-bold text-slate-900 tabular-nums mt-0.5">{areasScheduled}</p>
              </div>
              <div className="rounded-xl bg-emerald-50/60 border border-emerald-200/60 px-3 py-2">
                <span className="text-[10px] font-semibold text-emerald-700 uppercase">Completed</span>
                <p className="text-sm font-bold text-emerald-800 tabular-nums mt-0.5">{areasCompleted}</p>
              </div>
              <div className="rounded-xl bg-blue-50/60 border border-blue-200/60 px-3 py-2">
                <span className="text-[10px] font-semibold text-blue-700 uppercase">Running</span>
                <p className="text-sm font-bold text-blue-800 tabular-nums mt-0.5">{areasRunning}</p>
              </div>
              <div className="rounded-xl bg-slate-50/80 border border-slate-200/60 px-3 py-2">
                <span className="text-[10px] font-semibold text-slate-500 uppercase">Remaining</span>
                <p className="text-sm font-bold text-slate-800 tabular-nums mt-0.5">{areasRemaining}</p>
              </div>
              <div className="rounded-xl bg-amber-50/60 border border-amber-200/60 px-3 py-2">
                <span className="text-[10px] font-semibold text-amber-700 uppercase">Dups Excluded</span>
                <p className="text-sm font-bold text-amber-800 tabular-nums mt-0.5">{dupsExcluded}</p>
              </div>
              <div className="rounded-xl bg-rose-50/60 border border-rose-200/60 px-3 py-2">
                <span className="text-[10px] font-semibold text-rose-700 uppercase">Failed</span>
                <p className="text-sm font-bold text-rose-800 tabular-nums mt-0.5">{areasFailed}</p>
              </div>
            </div>

            {areaRows.length > 0 && (
              <div className="border border-slate-200/70 rounded-xl overflow-hidden">
                <div className="bg-slate-50/80 px-3.5 py-2 border-b border-slate-200/70 flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                    Area-Wise Execution Monitor
                  </span>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {areaRows.length} area{areaRows.length === 1 ? '' : 's'}
                  </span>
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
                      {areaRows.slice(0, 30).map((row: any, rIdx: number) => {
                        const rawSt = String(row.status || 'Pending');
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
                                  : 'bg-slate-100 text-slate-600 border-slate-200';
                        const leadsVal = row.leads_collected ?? 0;
                        return (
                          <tr key={`${row.area || row.locality}-${rIdx}`} className="hover:bg-slate-50/60">
                            <td className="px-3.5 py-2 font-medium text-slate-800">
                              {row.area || row.locality || '—'}
                              {row.city ? <span className="text-slate-400 font-normal"> · {row.city}</span> : null}
                            </td>
                            <td className="px-3.5 py-2 text-right font-semibold text-slate-900 tabular-nums">
                              {stLow === 'pending' ? '—' : leadsVal}
                            </td>
                            <td className="px-3.5 py-2 text-right text-slate-500 tabular-nums">
                              {stLow === 'pending' ? '—' : (row.duplicates ?? 0)}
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
            )}
          </section>
        );
      })()}

      {/* MINIMAL PILL NAVIGATION BAR (Matches Mail Sender 1:1) */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-2.5 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold transition-all duration-150 whitespace-nowrap cursor-pointer select-none flex-none ${
              activeTab === 'overview'
                ? 'bg-blue-50 text-blue-700 border border-blue-200/80 ring-2 ring-blue-500/10'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 border border-transparent'
            }`}
          >
            <Compass className={`w-3.5 h-3.5 shrink-0 ${activeTab === 'overview' ? 'text-blue-600' : 'text-slate-400'}`} />
            <span>Configuration &amp; Scraping Activity</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('tasks')}
            className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold transition-all duration-150 whitespace-nowrap cursor-pointer select-none flex-none ${
              activeTab === 'tasks'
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
      {/* VIEW 2: SCHEDULED TASKS MONITOR */}
      {/* ========================================================================= */}
      {activeTab === 'tasks' && (
        <ScheduledTasksMonitor
          userEmail={effectiveEmail}
          isKutchUser={isKutchUser}
          onScheduleDeleted={handleRefreshAll}
        />
      )}

      {/* ========================================================================= */}
      {/* VIEW 1: OVERVIEW & SCRAPING ACTIVITY */}
      {/* ========================================================================= */}
      {activeTab === 'overview' && (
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
                      Auto Send to EAS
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
                          setOptiAiRawResponse('');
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
                          {discoveryStatusText || `Discovering areas for ${city} via Place API...`}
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
                        className={`w-full px-3 py-2 rounded-xl border text-xs font-medium transition-all outline-none ${
                          isKeywordFixed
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
                              className={`px-2.5 py-1 rounded-full text-[10px] font-semibold border transition-all cursor-pointer ${
                                keywordInput === p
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

                  <div className="pt-2 border-t border-slate-200/70 space-y-3">
                    <div className="text-[11px] text-slate-500 bg-white px-3 py-2 rounded-xl border border-slate-200/80 leading-relaxed">
                      Runs automatically every day at the selected <strong className="text-slate-800">IST</strong> time in the background.
                    </div>
                    {!isEasyAdServerEnabled && (
                      <button
                        type="button"
                        onClick={handleSaveSettings}
                        disabled={isSaving}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition-all cursor-pointer disabled:opacity-50 active:scale-[0.98]"
                      >
                        {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                        <span>Save Configuration &amp; Schedule</span>
                      </button>
                    )}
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
                          className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border transition-colors cursor-pointer ${
                            autoSendEASMode !== 'disabled'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {autoSendEASMode !== 'disabled' ? 'Enabled' : 'Disabled'}
                        </button>
                      </div>

                      <div className="space-y-2">
                        <label
                          className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-all ${
                            autoSendEASMode === 'after_completion'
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
                          className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-all ${
                            autoSendEASMode === 'custom_time'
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
                      <button
                        type="button"
                        onClick={handleSaveSettings}
                        disabled={isSaving}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition-all cursor-pointer disabled:opacity-50 active:scale-[0.98]"
                      >
                        {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                        <span>Save Configuration &amp; Schedule</span>
                      </button>
                    </div>
                  </div>
                )}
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
                title="Force refresh areas from Place API"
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

          {/* Collapsible OptiAI Raw Response */}
          {showRawResponseModal && optiAiRawResponse && (
            <div className="bg-white border border-indigo-200/80 rounded-2xl p-4 shadow-2xs space-y-2 animate-in fade-in">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-indigo-900">
                  Fetched Place API Response for {displayCity || city}
                </h4>
                <span className="text-[10px] font-semibold text-indigo-600">
                  {discoveredAreas.length} parsed areas
                </span>
              </div>
              <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[11px] font-mono max-h-64 overflow-auto whitespace-pre-wrap break-words">
                {optiAiRawResponse}
              </pre>
            </div>
          )}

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
                      className={`p-2.5 rounded-xl border text-xs flex items-center justify-between gap-1.5 ${
                        isCurrent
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

          {/* Collapsible Kutch Localities Catalog */}
          {showCatalog && isKutchUser && (
            <div className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-3 animate-in fade-in">
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                Kutch Reference Locality Index ({kutchCatalog.length || 38} Localities)
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-60 overflow-y-auto pr-1">
                {kutchCatalog.map((loc: any, idx: number) => {
                  const isCurrent = idx === currentLocalityIndex;
                  return (
                    <div
                      key={idx}
                      className={`p-2.5 rounded-xl border text-xs flex items-center justify-between gap-1.5 ${
                        isCurrent ? 'bg-blue-50 border-blue-300 ring-1 ring-blue-500/20' : 'bg-slate-50/70 border-slate-200/70'
                      }`}
                    >
                      <span className="font-semibold text-slate-800 truncate" title={`${loc.locality}, ${loc.city}`}>
                        {loc.locality}
                      </span>
                      <span className="text-[10px] text-slate-400 shrink-0">#{idx + 1}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* RECENT SCRAPING HISTORY (Matches Leads Page Filter Bar + Data Table) */}
          <div className="space-y-3">
            {/* Filter & Action Toolbar */}
            <div className="bg-white border border-slate-200/70 rounded-2xl p-4 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-full bg-blue-50 border border-blue-100/80 flex items-center justify-center text-blue-600 shrink-0">
                  <Calendar className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Recent Scraping History</h2>
                  <p className="text-xs text-slate-500">
                    Execution logs for <strong className="text-slate-700">{effectiveEmail}</strong>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Search Input */}
                <div className="relative flex-1 sm:flex-initial min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="Filter by locality..."
                    aria-label="Filter scraping history by locality"
                    className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-full text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all"
                  />
                </div>

                {/* Status Filter */}
                <div className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-full px-3 py-1.5 text-xs font-semibold text-slate-700">
                  <Filter className="w-3 h-3 text-slate-400 shrink-0" />
                  <select
                    value={historyStatusFilter}
                    onChange={(e) => setHistoryStatusFilter(e.target.value as any)}
                    aria-label="Filter by run status"
                    className="bg-transparent text-xs font-semibold text-slate-700 focus:outline-none cursor-pointer"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="COMPLETED">Completed</option>
                    <option value="RUNNING">Running</option>
                    <option value="FAILED">Failed</option>
                  </select>
                </div>

                {/* Trigger Filter */}
                <div className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-full px-3 py-1.5 text-xs font-semibold text-slate-700">
                  <select
                    value={historyTriggerFilter}
                    onChange={(e) => setHistoryTriggerFilter(e.target.value as any)}
                    aria-label="Filter by trigger type"
                    className="bg-transparent text-xs font-semibold text-slate-700 focus:outline-none cursor-pointer"
                  >
                    <option value="ALL">All Triggers</option>
                    <option value="SCHEDULED">Scheduled</option>
                    <option value="MANUAL">Manual</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => refetchHistory()}
                  className="px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-50/80 hover:bg-slate-100 border border-slate-200/80 text-slate-700 transition-colors cursor-pointer"
                >
                  Refresh
                </button>

                <button
                  type="button"
                  onClick={() => setShowDeleteModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 transition-colors cursor-pointer"
                  title="Delete all schedules for this user"
                >
                  <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                  <span>Delete All Schedules</span>
                </button>
              </div>
            </div>

            {/* Loading / Error / Empty / Table States (Matching Leads Page) */}
            {loadingHistory ? (
              <div className="flex flex-col items-center justify-center py-20 bg-white rounded-2xl border border-slate-200 shadow-2xs gap-3">
                <div className="w-9 h-9 border-3 border-blue-500 border-t-transparent rounded-full animate-spin" />
                <p className="text-sm font-medium text-slate-500">Loading scraping history...</p>
              </div>
            ) : historyError ? (
              <div className="flex flex-col items-center justify-center py-16 bg-white rounded-2xl border border-rose-200 shadow-2xs text-center px-4">
                <AlertTriangle className="w-10 h-10 text-rose-400 mb-3" />
                <h3 className="text-base font-bold text-slate-800">Unable to load scraping history</h3>
                <p className="text-sm text-slate-500 mt-1 max-w-sm">
                  There was an error fetching execution logs. Please try again.
                </p>
                <button
                  type="button"
                  onClick={() => refetchHistory()}
                  className="mt-4 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : filteredHistory.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 bg-white rounded-2xl border border-slate-200 shadow-2xs text-center px-4">
                <Compass className="w-11 h-11 text-slate-300 mb-3" />
                <h3 className="text-base font-bold text-slate-800">
                  {historyResponse && historyResponse.length > 0 ? 'No matching runs found' : 'No scraping runs recorded yet'}
                </h3>
                <p className="text-sm text-slate-400 mt-1 max-w-sm">
                  {historyResponse && historyResponse.length > 0
                    ? 'Try adjusting your search or status filters.'
                    : 'Automated runs trigger at your scheduled IST time, or click "Run Scraping Now" above.'}
                </p>
                {(historySearch || historyStatusFilter !== 'ALL' || historyTriggerFilter !== 'ALL') && (
                  <button
                    type="button"
                    onClick={() => {
                      setHistorySearch('');
                      setHistoryStatusFilter('ALL');
                      setHistoryTriggerFilter('ALL');
                    }}
                    className="mt-4 px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Clear Filters
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Desktop & Tablet Table (1:1 with Leads Page) */}
                <div className="hidden md:block bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-visible">
                  <div tabIndex={0} role="region" aria-label="Recent scraping history table" className="w-full focus:outline-none">
                    <table className="w-full text-left border-separate border-spacing-0">
                      <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                        <tr>
                          <th className="px-4 py-3 border-b border-slate-200 rounded-tl-2xl">Date &amp; Time (IST)</th>
                          <th className="px-4 py-3 border-b border-slate-200">Trigger</th>
                          <th className="px-4 py-3 border-b border-slate-200">Status</th>
                          <th className="px-4 py-3 border-b border-slate-200">Localities</th>
                          <th className="px-4 py-3 border-b border-slate-200">Leads Collected</th>
                          <th className="px-4 py-3 border-b border-slate-200 rounded-tr-2xl text-right">Duplicates</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white text-xs">
                        {filteredHistory.map((run: any) => {
                          const startedAt = run.started_at
                            ? new Date(run.started_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
                            : '-';
                          const isSuccess = run.status === 'COMPLETED';
                          const isRunActive = run.status === 'RUNNING';

                          return (
                            <tr key={run._id} className="hover:bg-slate-50/70 transition-colors">
                              <td className="px-4 py-3.5 font-semibold text-slate-800 whitespace-nowrap">
                                {startedAt}
                              </td>
                              <td className="px-4 py-3.5">
                                <span
                                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                                    run.trigger_type === 'SCHEDULED'
                                      ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                      : 'bg-blue-50 text-blue-700 border-blue-200'
                                  }`}
                                >
                                  {run.trigger_type === 'SCHEDULED' ? 'Scheduled' : 'Manual'}
                                </span>
                              </td>
                              <td className="px-4 py-3.5">
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                                    isSuccess
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : isRunActive
                                        ? 'bg-amber-50 text-amber-700 border-amber-200 animate-pulse'
                                        : 'bg-rose-50 text-rose-700 border-rose-200'
                                  }`}
                                >
                                  {isSuccess && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
                                  {isRunActive && <Loader2 className="w-3 h-3 animate-spin text-amber-600" />}
                                  {!isSuccess && !isRunActive && <XCircle className="w-3 h-3 text-rose-600" />}
                                  <span>{run.status}</span>
                                </span>
                              </td>
                              <td className="px-4 py-3.5">
                                <div className="flex flex-wrap gap-1 max-w-xs">
                                  {run.localities_processed && run.localities_processed.length > 0 ? (
                                    <>
                                      {run.localities_processed.slice(0, 3).map((l: any, i: number) => (
                                        <span
                                          key={i}
                                          className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium"
                                        >
                                          {l.locality || l.city}
                                        </span>
                                      ))}
                                      {run.localities_processed.length > 3 && (
                                        <span
                                          title={run.localities_processed.slice(3).map((l: any) => l.locality || l.city).join(', ')}
                                          className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[11px] font-semibold"
                                        >
                                          +{run.localities_processed.length - 3} more
                                        </span>
                                      )}
                                    </>
                                  ) : (
                                    <span className="text-slate-400 text-[11px]">—</span>
                                  )}
                                </div>
                              </td>
                              <td className="px-4 py-3.5 font-bold text-slate-900 tabular-nums">
                                <span className="text-blue-600 font-extrabold">{run.total_collected || 0}</span>
                                <span className="text-slate-400 font-normal"> / {run.daily_limit_target || 500}</span>
                              </td>
                              <td className="px-4 py-3.5 text-right text-slate-500 tabular-nums">
                                {run.duplicates_filtered || 0}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Mobile Card List (Responsive counterpart matching Leads Page) */}
                <div className="md:hidden space-y-2.5">
                  {filteredHistory.map((run: any) => {
                    const startedAt = run.started_at
                      ? new Date(run.started_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
                      : '-';
                    const isSuccess = run.status === 'COMPLETED';
                    const isRunActive = run.status === 'RUNNING';

                    return (
                      <div
                        key={run._id}
                        className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900">{startedAt}</span>
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                              isSuccess
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : isRunActive
                                  ? 'bg-amber-50 text-amber-700 border-amber-200 animate-pulse'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            {isSuccess && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
                            {isRunActive && <Loader2 className="w-3 h-3 animate-spin text-amber-600" />}
                            {!isSuccess && !isRunActive && <XCircle className="w-3 h-3 text-rose-600" />}
                            <span>{run.status}</span>
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-xs">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              run.trigger_type === 'SCHEDULED'
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                : 'bg-blue-50 text-blue-700 border-blue-200'
                            }`}
                          >
                            {run.trigger_type === 'SCHEDULED' ? 'Scheduled' : 'Manual'}
                          </span>
                          <div className="font-bold text-slate-900 tabular-nums">
                            <span className="text-blue-600">{run.total_collected || 0}</span>
                            <span className="text-slate-400 font-normal"> / {run.daily_limit_target || 500} leads</span>
                            <span className="text-slate-400 font-normal ml-2">({run.duplicates_filtered || 0} dup)</span>
                          </div>
                        </div>

                        {run.localities_processed && run.localities_processed.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-1 border-t border-slate-100">
                            {run.localities_processed.slice(0, 3).map((l: any, i: number) => (
                              <span
                                key={i}
                                className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-medium"
                              >
                                {l.locality || l.city}
                              </span>
                            ))}
                            {run.localities_processed.length > 3 && (
                              <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[10px] font-semibold">
                                +{run.localities_processed.length - 3} more
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Native Modal Dialog for Delete All Schedules */}
      <dialog
        ref={deleteDialogRef}
        aria-labelledby="delete-schedules-title"
        closedby="any"
        onClose={() => {
          if (!isDeleting) setShowDeleteModal(false);
        }}
        className="m-auto bg-white rounded-3xl max-w-md w-[calc(100%-2rem)] p-6 shadow-2xl border border-slate-200/80 space-y-4 overscroll-contain backdrop:bg-slate-900/50 backdrop:backdrop-blur-xs backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-rose-50 border border-rose-100 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5 text-rose-600" />
          </div>
          <div>
            <h1 id="delete-schedules-title" className="text-base font-bold text-slate-900">
              Delete All Schedules?
            </h1>
            <p className="text-xs text-slate-500">
              Target: <strong className="text-slate-700">{effectiveEmail}</strong>
            </p>
          </div>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed">
          Are you sure you want to delete all schedules and execution runs for <strong className="text-slate-900">{effectiveEmail}</strong>? This will clear scheduled tasks and historical run records for this user only.
        </p>

        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-800 leading-normal">
          <strong>Strict User Isolation:</strong> This action will not delete or affect schedules belonging to any other user.
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            autoFocus
            disabled={isDeleting}
            onClick={() => setShowDeleteModal(false)}
            className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={isDeleting}
            onClick={handleDeleteAllSchedules}
            className="px-5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-xs transition-all cursor-pointer flex items-center gap-1.5 disabled:opacity-50 active:scale-95"
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Deleting...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-3.5 h-3.5" />
                <span>Yes, Delete All Schedules</span>
              </>
            )}
          </button>
        </div>
      </dialog>
    </div>
  );
}
