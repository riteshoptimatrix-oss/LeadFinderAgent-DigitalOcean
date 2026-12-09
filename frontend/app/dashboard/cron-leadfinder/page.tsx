'use client';

import { useState, useMemo, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  LayoutDashboard,
  Settings2,
  CalendarClock,
  Sparkles,
  MapPin,
  ShieldAlert,
} from 'lucide-react';
import api from '@/src/lib/axios';
import { isWorkspaceAdminRole } from '@/src/components/admin/userMeta';
import { PageHeader } from '@/src/components/common/PageHeader';
import SearchScrapingPreferences, {
  DEFAULT_CRON_CONFIG,
  type CronScrapingConfig,
} from '@/src/components/cron-leadfinder/SearchScrapingPreferences';
import CronOverview from '@/src/components/cron-leadfinder/CronOverview';
import { cn } from '@/src/lib/utils';

type Tab = 'overview' | 'configuration' | 'scheduled';

const TABS = [
  {
    id: 'overview',
    label: 'Overview',
    icon: LayoutDashboard,
    desc: 'Summary of automatic area-wise lead discovery & performance',
  },
  {
    id: 'configuration',
    label: 'Configuration & Scraping Activity',
    icon: Settings2,
    desc: 'Target areas, scraping settings, and live activity logs',
  },
  {
    id: 'scheduled',
    label: 'Scheduled Task & Monitor',
    icon: CalendarClock,
    desc: 'Manage cron schedules, run history, and task monitoring',
  },
] as const;

export default function CronLeadFinderPage() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<Tab>('overview');
  const [config, setConfig] = useState<CronScrapingConfig>(DEFAULT_CRON_CONFIG);
  const [isActive, setIsActive] = useState(false);
  const [todayCollected, setTodayCollected] = useState(0);
  const [lifetimeLeads, setLifetimeLeads] = useState(0);
  const [areasDiscovered] = useState(0);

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

  // Real-time progress tick while schedule is Active (frontend-only preview)
  useEffect(() => {
    if (!isActive) return;
    const timer = setInterval(() => {
      setTodayCollected((prev) => {
        if (prev >= config.dailyLimit) return prev;
        setLifetimeLeads((lt) => lt + 1);
        return prev + 1;
      });
    }, 2000);
    return () => clearInterval(timer);
  }, [isActive, config.dailyLimit]);

  const activeTabMeta = useMemo(
    () => TABS.find((t) => t.id === activeTab) || TABS[0],
    [activeTab]
  );
  const ActiveTabIcon = activeTabMeta.icon;

  if (!isProfileLoading && userProfile && !hasAccess) {
    return (
      <div className="w-full flex flex-col items-center justify-center py-24 px-4 text-center bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
        <div className="w-14 h-14 rounded-2xl bg-sky-50 border border-sky-200/80 flex items-center justify-center text-sky-600 mb-4 shadow-2xs">
          <ShieldAlert className="w-7 h-7" />
        </div>
        <h2 className="text-lg font-bold text-slate-900 mb-1.5">Access Restricted</h2>
        <p className="text-xs text-slate-500 max-w-md mb-6 leading-relaxed">
          Cron LeadFinder has been disabled for your account by your administrator. Please contact your system administrator to enable access.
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
          { label: 'Cron LeadFinder' },
        ]}
        title="Cron LeadFinder"
        description="Automated area-wise lead discovery on a recurring schedule."
        action={
          <span
            className={cn(
              'inline-flex items-center gap-2 px-3.5 py-2 rounded-full border text-xs font-semibold',
              isActive
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            )}
          >
            <span
              className={cn(
                'w-2 h-2 rounded-full animate-pulse',
                isActive ? 'bg-emerald-500' : 'bg-amber-500'
              )}
            />
            <span>{isActive ? 'Schedule Active' : 'Paused'}</span>
          </span>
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
          todayCollected={todayCollected}
          lifetimeLeads={lifetimeLeads}
          areasDiscovered={areasDiscovered}
          isActive={isActive}
          onToggleActive={() => setIsActive((prev) => !prev)}
          onGoToConfig={() => setActiveTab('configuration')}
        />
      ) : activeTab === 'configuration' ? (
        <SearchScrapingPreferences
          config={config}
          onSaveConfig={(next) => {
            setConfig(next);
          }}
        />
      ) : (
        <div className="w-full bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden flex flex-col">
          <div className="px-6 py-4 bg-gradient-to-br from-blue-50/90 via-indigo-50/50 to-white border-b border-slate-100 flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-full bg-white border border-blue-100 shadow-xs flex items-center justify-center text-blue-600 shrink-0">
              <ActiveTabIcon className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-[15px] font-bold text-slate-900 leading-tight">
                {activeTabMeta.label}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">{activeTabMeta.desc}</p>
            </div>
          </div>

          <div className="p-6 flex-1 flex flex-col">
            <TabPlaceholder
              title="Scheduled Task & Monitor"
              message="This Automatic Area Wise LeadFinder is coming soon"
              subtitle="Track recurring cron schedules, execution status, and task logs."
            />
          </div>
        </div>
      )}
    </div>
  );
}

function TabPlaceholder({
  title,
  message,
  subtitle,
}: {
  title: string;
  message: string;
  subtitle: string;
}) {
  return (
    <div className="w-full flex flex-col items-center justify-center py-16 px-6 text-center">
      <div className="relative mb-5">
        <div className="w-14 h-14 rounded-2xl bg-sky-50 border border-sky-200/80 flex items-center justify-center text-sky-600 shadow-2xs">
          <CalendarClock className="w-7 h-7" />
        </div>
        <div className="absolute -bottom-1.5 -right-1.5 w-6 h-6 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 shadow-xs">
          <MapPin className="w-3 h-3" />
        </div>
      </div>

      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200/80 text-[11px] font-semibold text-amber-700 mb-3">
        <Sparkles className="w-3 h-3" />
        {title} — Coming Soon
      </span>

      <h3 className="text-lg font-bold text-slate-900 mb-1.5">{message}</h3>
      <p className="text-xs text-slate-500 max-w-md leading-relaxed">
        {subtitle}
      </p>
    </div>
  );
}
