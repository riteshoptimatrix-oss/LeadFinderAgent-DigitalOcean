'use client';

import { useState, useEffect, useCallback } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import {
  Sparkles,
  ListTodo,
  History,
  BarChart3,
  Activity,
  Server,
  ShieldAlert,
  Rocket,
  CheckCircle2,
  Lock,
  Mail,
  Plus,
  Settings2,
  ArrowRight
} from 'lucide-react';
import { toast } from 'sonner';
import EmailLeadsSelection from '@/src/components/email-ai/EmailLeadsSelection';
import EmailTemplateManager from '@/src/components/email-ai/EmailTemplateManager';
import EmailCampaignWizard from '@/src/components/email-ai/EmailCampaignWizard';
import EmailCampaignHistory from '@/src/components/email-ai/EmailCampaignHistory';
import EmailAnalyticsDashboard from '@/src/components/email-ai/EmailAnalyticsDashboard';
import EmailLiveDashboard from '@/src/components/email-ai/EmailLiveDashboard';
import SMTPManager from '@/src/components/email-ai/SMTPManager';
import EmailErrorCenter from '@/src/components/email-ai/EmailErrorCenter';
import EmailErrorBoundary from '@/src/components/email-ai/EmailErrorBoundary';
import EmailTrackingDashboard from '@/src/components/email-ai/EmailTrackingDashboard';
import EmailTestingPanel from '@/src/components/email-ai/EmailTestingPanel';
import GuidedCampaignStepper, { WorkflowTabId } from '@/src/components/email-ai/GuidedCampaignStepper';
import { PageHeader } from '@/src/components/common/PageHeader';
import { cn } from '@/src/lib/utils';
import { Eye, FlaskConical, Users } from 'lucide-react';

export type Tab =
  | 'dashboard'
  | 'live'
  | 'tracking'
  | 'testing'
  | 'leads'
  | 'templates'
  | 'campaigns'
  | 'history'
  | 'smtp'
  | 'errors';

const VALID_TABS: Tab[] = [
  'dashboard',
  'live',
  'tracking',
  'testing',
  'leads',
  'templates',
  'campaigns',
  'history',
  'smtp',
  'errors'
];

// The 4 mandatory workflow steps in strict sequential order
const WORKFLOW_TAB_IDS: Tab[] = ['leads', 'templates', 'campaigns', 'live'];

const WORKFLOW_STEPS = [
  { id: 'leads' as Tab, label: '1. Select Leads', stepNum: 1 },
  { id: 'templates' as Tab, label: '2. Select Template', stepNum: 2 },
  { id: 'campaigns' as Tab, label: '3. Campaign Wizard', stepNum: 3 },
  { id: 'live' as Tab, label: '4. Start Campaign', stepNum: 4 },
];

export default function EmailAIPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<Tab>('dashboard');

  // Track workflow prerequisites in state
  const [selectedLeadsCount, setSelectedLeadsCount] = useState<number>(0);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');

  const refreshWorkflowState = useCallback(() => {
    try {
      const rawLeads = typeof window !== 'undefined' ? localStorage.getItem('email_selected_leads') : null;
      const leads = rawLeads ? JSON.parse(rawLeads) : [];
      setSelectedLeadsCount(Array.isArray(leads) ? leads.length : 0);

      const template = typeof window !== 'undefined' ? (localStorage.getItem('email_selected_template') || '') : '';
      setSelectedTemplateId(template);
    } catch {
      setSelectedLeadsCount(0);
      setSelectedTemplateId('');
    }
  }, []);

  useEffect(() => {
    refreshWorkflowState();
    const handleSync = () => refreshWorkflowState();
    window.addEventListener('storage', handleSync);
    window.addEventListener('email-ai-workflow-sync', handleSync);
    return () => {
      window.removeEventListener('storage', handleSync);
      window.removeEventListener('email-ai-workflow-sync', handleSync);
    };
  }, [refreshWorkflowState]);

  // Strict sequential validation rule
  const validateNavigation = (targetTab: Tab, notify = true): { allowed: boolean; redirectTab?: Tab } => {
    if (targetTab === 'testing' && (userProfile?.email || '').trim().toLowerCase() !== 'khushi.optimatrix@gmail.com') {
      return { allowed: false, redirectTab: 'dashboard' };
    }
    // Non-workflow tabs (Dashboard, History, SMTP, Errors) are always accessible
    if (!WORKFLOW_TAB_IDS.includes(targetTab)) {
      return { allowed: true };
    }

    // Step 1: Target Leads is the mandatory starting point
    if (targetTab === 'leads') {
      return { allowed: true };
    }

    // Step 2: Templates requires Step 1 (at least 1 lead selected)
    let leadCount = selectedLeadsCount;
    try {
      const rawLeads = localStorage.getItem('email_selected_leads');
      const parsed = rawLeads ? JSON.parse(rawLeads) : [];
      leadCount = Array.isArray(parsed) ? parsed.length : 0;
    } catch {}

    if (leadCount === 0) {
      if (notify) {
        toast.info('Start with Step 1: Choose Recipients', {
          description: 'Select at least one business contact before preparing your email message.'
        });
      }
      return { allowed: false, redirectTab: 'leads' };
    }

    if (targetTab === 'templates') {
      return { allowed: true };
    }

    // Step 3: Campaign Wizard requires Step 1 (leads) AND Step 2 (template selected)
    const templateId = typeof window !== 'undefined' ? localStorage.getItem('email_selected_template') : null;
    if (!templateId) {
      if (notify) {
        toast.info('Complete Step 2: Prepare Your Message', {
          description: 'Choose or create an email template before reviewing and launching your campaign.'
        });
      }
      return { allowed: false, redirectTab: 'templates' };
    }

    if (targetTab === 'campaigns') {
      return { allowed: true };
    }

    // Step 4: Live Dispatch requires campaign to be launched from Wizard
    if (targetTab === 'live') {
      // If user is in the middle of creation flow and has not launched yet
      const hasActiveCampaign = typeof window !== 'undefined' && Boolean(localStorage.getItem('email_active_campaign'));
      if (!hasActiveCampaign && (activeTab === 'leads' || activeTab === 'templates' || activeTab === 'campaigns')) {
        if (notify) {
          toast.error('Step 3 Required: Complete Campaign Wizard', {
            description: 'You must complete the Campaign Wizard and click "Start Campaign" to enter live dispatch.'
          });
        }
        return { allowed: false, redirectTab: 'campaigns' };
      }
    }

    return { allowed: true };
  };

  const handleTabClick = (targetTab: Tab) => {
    refreshWorkflowState();
    const result = validateNavigation(targetTab, true);
    if (!result.allowed) {
      if (result.redirectTab) {
        setActiveTab(result.redirectTab);
      }
      return;
    }
    setActiveTab(targetTab);
  };

  const handleResetWorkflow = useCallback(() => {
    try {
      if (typeof window !== 'undefined') {
        localStorage.removeItem('email_selected_leads');
        localStorage.removeItem('email_selected_template');
        localStorage.removeItem('email_active_campaign');
        window.dispatchEvent(new CustomEvent('email-ai-workflow-reset'));
        window.dispatchEvent(new CustomEvent('email-ai-workflow-sync'));
      }
    } catch {}
    setSelectedLeadsCount(0);
    setSelectedTemplateId('');
    if (activeTab === 'templates' || activeTab === 'campaigns' || activeTab === 'live') {
      setActiveTab('leads');
    }
    toast.info('Campaign setup reset. You can start fresh from Step 1.');
  }, [activeTab]);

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
    refetchOnWindowFocus: false,
  });

  const isAdmin =
    userProfile?.role?.toLowerCase() === 'admin' ||
    userProfile?.is_superuser === true;

  const hasAccess = isAdmin || userProfile?.email_automation_access === true;
  const canAccessEmailTesting = (userProfile?.email || '').trim().toLowerCase() === 'khushi.optimatrix@gmail.com';

  // User-wise selector for Admin (strictly single-user view, never combined/global)
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const { data: usersList = [] } = useQuery({
    queryKey: ['email-ai-users-list'],
    queryFn: async () => {
      try {
        const res = await api.get('/leads/assignable-users');
        const raw = Array.isArray(res.data) ? res.data : (res.data?.users || res.data?.data || []);
        return Array.isArray(raw) ? raw : [];
      } catch {
        return [];
      }
    },
    enabled: Boolean(isAdmin),
    staleTime: 60000,
  });

  const effectiveTargetUserId = isAdmin && selectedUserId ? selectedUserId : undefined;

  // Fetch SMTP profiles for the status pill
  const { data: smtpProfiles = [] } = useQuery({
    queryKey: ['email-ai-smtp', effectiveTargetUserId || 'self'],
    queryFn: async () => {
      try {
        const res = await api.get('/email-ai/smtp', {
          params: effectiveTargetUserId ? { target_user_id: effectiveTargetUserId } : undefined
        });
        return Array.isArray(res.data) ? res.data : [];
      } catch {
        return [];
      }
    },
    staleTime: 10000
  });

  // Real-time sync listener
  useEffect(() => {
    const handleEmailSync = () => {
      queryClient.invalidateQueries({ queryKey: ['email-ai-header-analytics'] });
      queryClient.invalidateQueries({ queryKey: ['email-ai-analytics'] });
      queryClient.invalidateQueries({ queryKey: ['email-ai-smtp'] });
    };
    window.addEventListener('email-ai-live-event', handleEmailSync);

    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel('email-ai-sync');
      channel.onmessage = (event) => {
        if (event.data?.type === 'campaign_updated' || event.data?.type === 'stats_updated') {
          handleEmailSync();
        }
      };
    } catch {}

    return () => {
      window.removeEventListener('email-ai-live-event', handleEmailSync);
      if (channel) channel.close();
    };
  }, [queryClient]);

  // Sync tab with URL
  useEffect(() => {
    const tabParam = searchParams.get('tab') as Tab;
    if (tabParam === 'smtp') {
      router.replace('/dashboard/settings?tab=email');
      return;
    }
    if (tabParam && VALID_TABS.includes(tabParam)) {
      const check = validateNavigation(tabParam, false);
      if (check.allowed) {
        setActiveTab(tabParam);
      } else if (check.redirectTab) {
        setActiveTab(check.redirectTab);
      }
    }
  }, [searchParams, router]);

  // Handle cross-component tab change events
  useEffect(() => {
    const handleTabChange = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail) return;
      const requested = String(detail);

      if (requested === 'smtp' || requested === 'senders') {
        router.push('/dashboard/settings?tab=email');
        return;
      }

      let mapped: string = requested;
      if (requested === 'wizard' || requested === 'campaign') mapped = 'campaigns';
      if (requested === 'analytics' || requested === 'overview') mapped = 'dashboard';
      if (requested === 'select-leads') mapped = 'leads';

      if (VALID_TABS.includes(mapped as Tab)) {
        refreshWorkflowState();
        const check = validateNavigation(mapped as Tab, true);
        if (check.allowed) {
          setActiveTab(mapped as Tab);
        } else if (check.redirectTab) {
          setActiveTab(check.redirectTab);
        }
      }
    };

    window.addEventListener('change-tab', handleTabChange);
    return () => window.removeEventListener('change-tab', handleTabChange);
  }, [refreshWorkflowState, router]);

  const activeSenders = Array.isArray(smtpProfiles)
    ? smtpProfiles.filter((s: any) => s.is_active !== false)
    : [];
  const hasActiveSender = activeSenders.length > 0;
  const hasActiveCampaign =
    typeof window !== 'undefined' && Boolean(localStorage.getItem('email_active_campaign'));

  const nextWorkflowStep: WorkflowTabId =
    selectedLeadsCount === 0 ? 'leads' : !selectedTemplateId ? 'templates' : 'campaigns';

  // Streamlined top navigation (SMTP configuration lives in Settings -> Mail Sender)
  const tabs: Array<{ id: Tab; label: string; icon: any; badge?: string; isWorkflowGroup?: boolean }> = [
    { id: 'dashboard', label: 'Analytics', icon: BarChart3 },
    { id: nextWorkflowStep, label: 'Campaign Setup', icon: Rocket, isWorkflowGroup: true },
    { id: 'live', label: 'Live Dispatch', icon: Activity, badge: 'Live' },
    { id: 'tracking', label: 'Email Tracking', icon: Eye },
    ...(canAccessEmailTesting ? [{ id: 'testing' as Tab, label: 'Email Testing', icon: FlaskConical }] : []),
    { id: 'history', label: 'History', icon: History },
    { id: 'errors', label: 'Deliverability', icon: ShieldAlert },
  ];

  // Access restricted view
  if (!isProfileLoading && userProfile && !hasAccess) {
    return (
      <div className="w-full flex flex-col items-center justify-center py-24 px-4 text-center animate-in fade-in">
        <div className="w-16 h-16 rounded-3xl bg-amber-50 border border-amber-200/80 flex items-center justify-center text-amber-600 mb-4">
          <ShieldAlert className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-bold text-slate-900 mb-2">Access Restricted</h2>
        <p className="text-sm text-slate-500 max-w-md mb-6 leading-relaxed">
          Email AI Agent has been disabled for your account by your administrator. Please contact your system administrator to enable access.
        </p>
        <button
          onClick={() => router.push('/dashboard')}
          className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-all shadow-sm active:scale-95 cursor-pointer"
        >
          Return to Dashboard
        </button>
      </div>
    );
  }

  const isWorkflowTab = WORKFLOW_TAB_IDS.includes(activeTab);

  return (
    <div className="w-full space-y-5 pb-12">

      {/* TOP HEADER (Matches Leads Page minimal card header) */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
            <Mail className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-lg lg:text-xl font-bold text-slate-900 tracking-tight">Email AI Agent</h1>

              {/* Admin User-Wise Selector Pill */}
              {isAdmin && (
                <div className="inline-flex items-center gap-1.5 bg-slate-50/80 hover:bg-slate-100 border border-slate-200/80 rounded-full px-3 py-1 text-xs font-semibold text-slate-700 transition-colors">
                  <Users className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <select
                    value={selectedUserId}
                    onChange={(e) => setSelectedUserId(e.target.value)}
                    className="bg-transparent text-xs font-semibold text-slate-700 focus:outline-none cursor-pointer pr-1 max-w-[180px]"
                    title="View Email AI Agent user-wise (no combined admin stats)"
                  >
                    <option value="">
                      {userProfile?.email ? `${userProfile.email} (My Account)` : 'My Account'}
                    </option>
                    {usersList
                      .filter((u: any) => {
                        const uid = String(u._id || u.id || '');
                        const myId = String(userProfile?.id || userProfile?._id || '');
                        return uid && uid !== myId;
                      })
                      .map((u: any) => {
                        const uid = String(u._id || u.id);
                        const label = u.full_name ? `${u.full_name} (${u.email})` : u.email;
                        return (
                          <option key={uid} value={uid}>
                            {label}
                          </option>
                        );
                      })}
                  </select>
                </div>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Reliable email outreach with verified sender readiness, event-level telemetry, and campaign controls.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
          <button
            type="button"
            onClick={() => router.push('/dashboard/settings?tab=email')}
            className={cn(
              'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs font-semibold transition-all cursor-pointer',
              hasActiveSender
                ? 'bg-emerald-50 border-emerald-200/80 text-emerald-700 hover:bg-emerald-100'
                : 'bg-amber-50 border-amber-200/80 text-amber-700 hover:bg-amber-100'
            )}
            title="Configure Email AI Agent in Settings"
          >
            <span
              className={cn(
                'w-1.5 h-1.5 rounded-full',
                hasActiveSender ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
              )}
            />
            {hasActiveSender
              ? `${activeSenders.length} Active Sender${activeSenders.length > 1 ? 's' : ''}`
              : 'Setup Required'}
          </button>

          <button
            type="button"
            onClick={() => router.push('/dashboard/settings?tab=email')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-slate-50/80 text-slate-700 hover:text-slate-900 border border-slate-200/80 hover:bg-slate-100 transition-all cursor-pointer"
            title="DNS & Sender Settings"
          >
            <Settings2 className="w-3.5 h-3.5 text-slate-500" />
            <span>Sender Settings</span>
          </button>

          <button
            type="button"
            onClick={() => handleTabClick('leads')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-all cursor-pointer active:scale-[0.98]"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Campaign</span>
          </button>
        </div>
      </div>

      {/* MINIMAL PILL NAVIGATION BAR */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-2.5 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.isWorkflowGroup
              ? activeTab === 'leads' || activeTab === 'templates' || activeTab === 'campaigns'
              : activeTab === tab.id;
            return (
              <button
                key={tab.label}
                onClick={() => handleTabClick(tab.id)}
                className={cn(
                  'relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold transition-all duration-150 whitespace-nowrap cursor-pointer select-none flex-none',
                  isActive
                    ? 'bg-blue-50 text-blue-700 border border-blue-200/80 ring-2 ring-blue-500/10'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 border border-transparent'
                )}
              >
                <Icon className={cn('w-3.5 h-3.5 shrink-0', isActive ? 'text-blue-600' : 'text-slate-400')} />
                <span>{tab.label}</span>

                {'badge' in tab && tab.badge === 'Live' && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 ml-0.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Live
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* FRIENDLY ONBOARDING BANNER WHEN NO SMTP SENDER IS ACTIVE */}
      {!hasActiveSender && activeTab === 'dashboard' && (
        <div className="bg-amber-50/70 border border-amber-200/80 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <Server className="w-4 h-4" />
            </div>
            <div>
              <p className="text-xs sm:text-sm font-bold text-amber-950">Sender setup required before launching campaigns</p>
              <p className="text-xs text-amber-800 mt-0.5">
                Configure an active SMTP sender and verify your domain&apos;s SPF, DKIM, and DMARC records for reliable inbox delivery.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => router.push('/dashboard/settings?tab=email')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-all cursor-pointer"
            >
              <span>Configure SMTP</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ── Guided 3-Step Campaign Setup (Visible on Analytics & Workflow Steps) ── */}
      {(activeTab === 'dashboard' || activeTab === 'leads' || activeTab === 'templates' || activeTab === 'campaigns') && (
        <GuidedCampaignStepper
          activeStep={
            activeTab === 'leads' || activeTab === 'templates' || activeTab === 'campaigns'
              ? activeTab
              : null
          }
          selectedLeadsCount={selectedLeadsCount}
          selectedTemplateId={selectedTemplateId}
          hasActiveCampaign={hasActiveCampaign}
          hasActiveSender={hasActiveSender}
          onSelectStep={(step) => handleTabClick(step)}
          onConfigureSender={() => router.push('/dashboard/settings?tab=email')}
          onResetWorkflow={handleResetWorkflow}
        />
      )}

      {/* ── Main Content Area ── */}
      <div className="flex-1 animate-in fade-in duration-150">
        <EmailErrorBoundary>
          {activeTab === 'dashboard' && <EmailAnalyticsDashboard targetUserId={effectiveTargetUserId} />}
          {activeTab === 'live' && <EmailLiveDashboard targetUserId={effectiveTargetUserId} />}
          {activeTab === 'tracking' && <EmailTrackingDashboard targetUserId={effectiveTargetUserId} />}
          {activeTab === 'testing' && canAccessEmailTesting && <EmailTestingPanel />}
          {activeTab === 'leads' && <EmailLeadsSelection targetUserId={effectiveTargetUserId} />}
          {activeTab === 'templates' && <EmailTemplateManager targetUserId={effectiveTargetUserId} />}
          {activeTab === 'campaigns' && <EmailCampaignWizard targetUserId={effectiveTargetUserId} />}
          {activeTab === 'history' && <EmailCampaignHistory targetUserId={effectiveTargetUserId} />}
          {activeTab === 'smtp' && <SMTPManager targetUserId={effectiveTargetUserId} />}
          {activeTab === 'errors' && <EmailErrorCenter targetUserId={effectiveTargetUserId} />}
        </EmailErrorBoundary>
      </div>
    </div>
  );
}
