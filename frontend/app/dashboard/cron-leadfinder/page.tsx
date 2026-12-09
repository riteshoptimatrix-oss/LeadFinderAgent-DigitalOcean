'use client';

import { useState, useMemo } from 'react';
import {
  LayoutDashboard,
  Settings2,
  CalendarClock,
  Sparkles,
  MapPin,
} from 'lucide-react';
import { PageHeader } from '@/src/components/common/PageHeader';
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
  const [activeTab, setActiveTab] = useState<Tab>('overview');

  const activeTabMeta = useMemo(
    () => TABS.find((t) => t.id === activeTab) || TABS[0],
    [activeTab]
  );
  const ActiveTabIcon = activeTabMeta.icon;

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
          <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-800">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            <span>Coming Soon</span>
          </span>
        }
      />

      {/* Navigation Tabs */}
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
              <Icon
                className={cn(
                  'w-3.5 h-3.5 transition-colors',
                  isActive ? 'text-white' : 'text-slate-400'
                )}
              />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Main Workspace Card */}
      <div className="bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden flex flex-col">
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
          {activeTab === 'overview' && (
            <TabPlaceholder
              title="Overview"
              message="This Automatic Area Wise LeadFinder is coming soon"
              subtitle="View total scheduled jobs, area coverage, and discovered leads at a glance."
            />
          )}

          {activeTab === 'configuration' && (
            <TabPlaceholder
              title="Configuration & Scraping Activity"
              message="This Automatic Area Wise LeadFinder is coming soon"
              subtitle="Configure target areas, categories, and monitor live scraping activity."
            />
          )}

          {activeTab === 'scheduled' && (
            <TabPlaceholder
              title="Scheduled Task & Monitor"
              message="This Automatic Area Wise LeadFinder is coming soon"
              subtitle="Track recurring cron schedules, execution status, and task logs."
            />
          )}
        </div>
      </div>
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
