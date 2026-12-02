'use client';

import { useState, useMemo } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { PageHeader } from '@/src/components/common/PageHeader';
import {
  Sparkles,
  MessageSquare,
  ListTodo,
  History,
  BarChart3,
  Settings2,
  ShieldAlert,
  Rocket,
  Lock,
} from 'lucide-react';
import LeadsSelection from '@/src/components/whatsapp-ai/LeadsSelection';
import TemplateManager from '@/src/components/whatsapp-ai/TemplateManager';
import CampaignWizard from '@/src/components/whatsapp-ai/CampaignWizard';
import CampaignHistory from '@/src/components/whatsapp-ai/CampaignHistory';
import AnalyticsDashboard from '@/src/components/whatsapp-ai/AnalyticsDashboard';
import WhatsAppConfigModal from '@/src/components/whatsapp-ai/WhatsAppConfigModal';
import { cn } from '@/src/lib/utils';

type Tab = 'dashboard' | 'leads' | 'templates' | 'campaigns' | 'history';

const TABS = [
  { id: 'dashboard', label: 'Dashboard', icon: BarChart3, desc: 'Analytics & Overview' },
  { id: 'leads', label: 'Select Leads', icon: ListTodo, desc: 'Pick target audience' },
  { id: 'templates', label: 'AI Templates', icon: Sparkles, desc: 'Create message templates' },
  { id: 'campaigns', label: 'Campaign Wizard', icon: MessageSquare, desc: 'Launch new campaigns' },
  { id: 'history', label: 'History', icon: History, desc: 'View past runs' },
] as const;

export default function WhatsAppAIPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlTab = searchParams.get('tab') as Tab | null;
  const initialTab: Tab =
    urlTab && ['dashboard', 'leads', 'templates', 'campaigns', 'history'].includes(urlTab)
      ? urlTab
      : 'dashboard';

  const [tabOverride, setTabOverride] = useState<Tab | null>(null);
  const [showConfigModal, setShowConfigModal] = useState(false);

  const activeTab = tabOverride ?? initialTab;
  const setActiveTab = (next: Tab) => setTabOverride(next);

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

  const hasAccess = isAdmin || userProfile?.whatsapp_automation_access === true;

  // Fetch WhatsApp Cloud API connection status
  const { data: config } = useQuery({
    queryKey: ['wa-ai-config'],
    queryFn: async () => {
      const res = await api.get('/whatsapp-ai/config');
      return res.data;
    },
    enabled: hasAccess,
  });

  const isConnected = Boolean(config?.is_configured && config?.connection_status !== 'invalid_credentials');
  const isInvalidCreds = config?.connection_status === 'invalid_credentials';

  const activeTabMeta = useMemo(
    () => TABS.find((t) => t.id === activeTab) || TABS[0],
    [activeTab]
  );
  const ActiveTabIcon = activeTabMeta.icon;

  if (!isProfileLoading && userProfile && !hasAccess) {
    return (
      <div className="w-full flex flex-col items-center justify-center py-24 px-4 text-center bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
        <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200/80 flex items-center justify-center text-emerald-600 mb-4 shadow-2xs">
          <ShieldAlert className="w-7 h-7" />
        </div>
        <h2 className="text-lg font-bold text-slate-900 mb-1.5">Access Restricted</h2>
        <p className="text-xs text-slate-500 max-w-md mb-6 leading-relaxed">
          WhatsApp Automation has been disabled for your account by your administrator. Please contact your system administrator to enable access.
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
        breadcrumbs={[{ label: 'Outreach', href: '#' }, { label: 'WhatsApp Automation' }]}
        title="WhatsApp Automation"
        description="WhatsApp outreach workspace powered by Meta Cloud API with template management and opt-in readiness checks."
        action={
          <div className="flex flex-wrap items-center gap-2.5">
            {isConnected ? (
              <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>Meta API: {config?.verified_phone || 'Connected'}</span>
              </span>
            ) : isInvalidCreds ? (
              <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
                <span className="w-2 h-2 rounded-full bg-red-500" />
                <span>Connection Error — Check Credentials</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-700">
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                <span>Setup Required — Not Connected</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowConfigModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-[13.5px] font-semibold rounded-xl text-slate-700 bg-white border border-slate-200/80 hover:bg-slate-50/90 hover:text-slate-900 shadow-xs transition-all duration-200 cursor-pointer"
            >
              <Settings2 className="w-4 h-4 text-slate-500" />
              <span>{isConnected ? 'Settings' : 'Configure API'}</span>
            </button>

            <button
              type="button"
              disabled={!isConnected}
              title={!isConnected ? 'Connect Meta WhatsApp Cloud API in Settings before launching campaigns' : 'Create a new WhatsApp campaign'}
              onClick={() => isConnected && setActiveTab('campaigns')}
              className={cn(
                'inline-flex items-center gap-2 px-4 py-2 text-[13.5px] font-semibold rounded-full transition-all duration-200',
                isConnected
                  ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-sm shadow-blue-600/20 active:scale-[0.98] cursor-pointer'
                  : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
              )}
            >
              {isConnected ? <Rocket className="w-4 h-4" /> : <Lock className="w-3.5 h-3.5" />}
              <span>{isConnected ? 'New Campaign' : 'Campaigns Locked'}</span>
            </button>
          </div>
        }
      />

      {/* Navigation Tabs matching Leads & Search Lead theme */}
      <div className="flex items-center gap-1.5 p-1.5 bg-white rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] inline-flex overflow-x-auto w-full md:w-auto max-w-full">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as Tab)}
              className={cn(
                'flex items-center gap-2 px-4 py-2 rounded-xl transition-all duration-200 text-xs font-semibold whitespace-nowrap cursor-pointer',
                isActive
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              )}
            >
              <Icon className={cn('w-3.5 h-3.5 transition-colors', isActive ? 'text-white' : 'text-slate-400')} />
              {tab.label}
              {tab.id === 'campaigns' && !isConnected && (
                <Lock className={cn('w-3 h-3 ml-0.5', isActive ? 'text-blue-100' : 'text-slate-400')} />
              )}
            </button>
          );
        })}
      </div>

      {/* Main Workspace Card matching Search Lead & Leads containers */}
      <div className="bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden flex flex-col">
        <div className="px-6 py-4 bg-gradient-to-br from-blue-50/90 via-indigo-50/50 to-white border-b border-slate-100 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-full bg-white border border-blue-100 shadow-xs flex items-center justify-center text-blue-600 shrink-0">
            <ActiveTabIcon className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-[15px] font-bold text-slate-900 leading-tight">{activeTabMeta.label}</h2>
            <p className="text-xs text-slate-500 mt-0.5">{activeTabMeta.desc}</p>
          </div>
        </div>

        <div className="p-6 flex-1 flex flex-col">
          {activeTab === 'dashboard' && (
            <AnalyticsDashboard
              onOpenSettings={() => setShowConfigModal(true)}
              onNavigateTab={(tab) => setActiveTab(tab as Tab)}
            />
          )}
          {activeTab === 'leads' && <LeadsSelection />}
          {activeTab === 'templates' && <TemplateManager />}
          {activeTab === 'campaigns' && <CampaignWizard />}
          {activeTab === 'history' && <CampaignHistory />}
        </div>
      </div>

      <WhatsAppConfigModal
        isOpen={showConfigModal}
        onClose={() => setShowConfigModal(false)}
      />
    </div>
  );
}
