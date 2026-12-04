'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import {
  Palette,
  Check,
  Loader2,
  Settings2,
  User,
  Shield,
  Users,
  Mail,
  MessageSquare,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/src/lib/utils';
import { useQuery } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { useAuthStore } from '@/src/features/auth/store';
import { isWorkspaceAdminRole } from '@/src/components/admin/userMeta';

const ProfileSettings = React.lazy(() => import('@/components/settings/ProfileSettings'));
const AccountSettings = React.lazy(() => import('@/components/settings/AccountSettings'));
const SecuritySettings = React.lazy(() => import('@/components/settings/SecuritySettings'));
const CRMSettings = React.lazy(() => import('@/components/settings/CRMSettings'));
const EmailSettings = React.lazy(() => import('@/components/settings/EmailSettings'));
const WhatsAppSettings = React.lazy(() => import('@/components/settings/WhatsAppSettings'));

interface SettingTab {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'Personal' | 'Workspace' | 'Integrations';
  desc: string;
}

const TABS: SettingTab[] = [
  { id: 'profile', label: 'Profile', icon: User, group: 'Personal', desc: 'Personal info & avatar' },
  { id: 'account', label: 'Account', icon: Settings2, group: 'Personal', desc: 'Locale & data export' },
  { id: 'security', label: 'Security', icon: Shield, group: 'Personal', desc: 'Password & compliance' },
  { id: 'crm', label: 'CRM & Scoring', icon: Users, group: 'Workspace', desc: 'Sales pipeline & score thresholds' },
  { id: 'email', label: 'Email AI Agent', icon: Mail, group: 'Integrations', desc: 'SMTP & tracking rules' },
  { id: 'whatsapp', label: 'WhatsApp Gateway', icon: MessageSquare, group: 'Integrations', desc: 'Cloud API credentials' }
];

const GROUPS = ['Personal', 'Workspace', 'Integrations'] as const;

export default function SettingsDashboard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const authUser = useAuthStore((state) => state.user);

  // Fetch full user profile to get real-time dynamic permissions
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
    refetchOnWindowFocus: false,
  });

  const isAdmin = isWorkspaceAdminRole(
    userProfile?.role || authUser?.role,
    userProfile?.is_superuser,
    userProfile?.is_platform_admin
  );

  const hasEmailAccess =
    isAdmin ||
    Boolean(userProfile?.email_automation_access ?? (authUser as any)?.email_automation_access);

  const hasWhatsAppAccess =
    isAdmin ||
    Boolean(userProfile?.whatsapp_automation_access ?? (authUser as any)?.whatsapp_automation_access);

  // Dynamically filter tabs based on user permissions
  const visibleTabs = useMemo(() => {
    return TABS.filter((tab) => {
      if (tab.id === 'crm' && !isAdmin) return false;
      if (tab.id === 'email' && !hasEmailAccess) return false;
      if (tab.id === 'whatsapp' && !hasWhatsAppAccess) return false;
      return true;
    });
  }, [isAdmin, hasEmailAccess, hasWhatsAppAccess]);

  const [activeTab, setActiveTab] = useState(searchParams.get('tab') || 'profile');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Sync tab state with URL and enforce permission guard
  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab && visibleTabs.some((t) => t.id === tab)) {
      setActiveTab(tab);
    } else if (tab && !visibleTabs.some((t) => t.id === tab)) {
      // Redirect unknown or disabled tab query param to profile
      setActiveTab('profile');
      router.replace('/dashboard/settings?tab=profile');
    }
  }, [searchParams, visibleTabs, router]);

  const handleTabChange = (id: string) => {
    if (hasUnsavedChanges) {
      if (!window.confirm('You have unsaved changes. Are you sure you want to switch tabs?')) return;
    }
    setActiveTab(id);
    setHasUnsavedChanges(false);
    router.push(`/dashboard/settings?tab=${id}`);
  };

  const handleSave = async () => {
    setIsSaving(true);
    // Dispatch save event to the active tab's dedicated save mutation
    window.dispatchEvent(new CustomEvent('save-active-settings-tab', { detail: { tab: activeTab } }));
    setTimeout(() => {
      setIsSaving(false);
    }, 800);
  };

  const handleReset = () => {
    window.dispatchEvent(new CustomEvent('reset-active-settings-tab', { detail: { tab: activeTab } }));
    setHasUnsavedChanges(false);
    toast.info('Changes discarded');
  };

  const activeTabMeta = useMemo(() => {
    return visibleTabs.find((t) => t.id === activeTab) || visibleTabs[0] || TABS[0];
  }, [activeTab, visibleTabs]);

  const supportsGlobalActions = ['profile', 'security', 'crm', 'email', 'whatsapp'].includes(activeTab);

  return (
    <div className="w-full space-y-5 pb-12">
      {/* TOP HEADER (Matches Leads Page minimal white card theme) */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
            <Settings2 className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-lg lg:text-xl font-bold text-slate-900 tracking-tight">Settings</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Manage your profile and workspace. Changes apply only after you press Save.
            </p>
          </div>
        </div>
      </div>

      {/* CLEAN HORIZONTAL TAB BAR */}
      <div className="bg-white border border-slate-200/70 rounded-2xl px-3 sm:px-4 py-1.5 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
        <div
          role="tablist"
          aria-label="Settings sections"
          className="flex items-center gap-1.5 overflow-x-auto"
        >
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`settings-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleTabChange(tab.id)}
                className={cn(
                  'relative inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-xs sm:text-[13px] whitespace-nowrap transition-all duration-150 cursor-pointer flex-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600',
                  isActive
                    ? 'bg-blue-50/80 text-blue-700 font-semibold after:content-[""] after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:bg-blue-600 after:rounded-full'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 font-medium'
                )}
              >
                <Icon className={cn('w-3.5 h-3.5 transition-colors', isActive ? 'text-blue-600' : 'text-slate-400')} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB PANEL */}
      <div
        role="tabpanel"
        aria-labelledby={`settings-tab-${activeTabMeta.id}`}
        tabIndex={0}
        className="focus:outline-none"
      >
        <Suspense
          fallback={
            <div className="bg-white border border-slate-200/70 rounded-2xl p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col gap-5 animate-pulse">
              <div className="h-20 w-full bg-slate-50 border border-slate-100 rounded-2xl" />
              <div className="h-56 w-full bg-slate-50 border border-slate-100 rounded-2xl" />
            </div>
          }
        >
          {activeTab === 'profile' && <ProfileSettings setHasUnsavedChanges={setHasUnsavedChanges} />}
          {activeTab === 'account' && <AccountSettings setHasUnsavedChanges={setHasUnsavedChanges} />}
          {activeTab === 'security' && <SecuritySettings setHasUnsavedChanges={setHasUnsavedChanges} />}
          {activeTab === 'crm' && <CRMSettings setHasUnsavedChanges={setHasUnsavedChanges} />}
          {activeTab === 'email' && <EmailSettings setHasUnsavedChanges={setHasUnsavedChanges} />}
          {activeTab === 'whatsapp' && <WhatsAppSettings setHasUnsavedChanges={setHasUnsavedChanges} />}

          {!['profile', 'account', 'security', 'crm', 'email', 'whatsapp'].includes(activeTab) && (
            <div className="bg-white border border-slate-200/70 rounded-2xl p-12 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col items-center justify-center text-center">
              <div className="h-12 w-12 rounded-full bg-slate-50 border border-slate-200/80 flex items-center justify-center mb-3">
                <Palette className="h-5 w-5 text-slate-400" />
              </div>
              <h2 className="text-sm font-bold text-slate-900 mb-1">Section in Preparation</h2>
              <p className="text-xs text-slate-500 max-w-sm">
                The <strong>{activeTabMeta.label}</strong> configuration section is not available yet.
              </p>
            </div>
          )}
        </Suspense>
      </div>

      {/* BOTTOM ACTION BAR (Matches reference UI/UX) */}
      {supportsGlobalActions && (
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-1">
          <div role="status" className="flex items-center gap-1.5 text-xs font-medium">
            {hasUnsavedChanges ? (
              <span className="inline-flex items-center gap-1.5 text-amber-600 font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                Unsaved changes
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-emerald-600">
                <Check className="w-3.5 h-3.5" />
                All changes saved
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 self-end sm:self-auto">
            <button
              type="button"
              onClick={handleReset}
              disabled={!hasUnsavedChanges || isSaving}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200/80 text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!hasUnsavedChanges || isSaving}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-all cursor-pointer active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{isSaving ? 'Saving...' : 'Save changes'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
