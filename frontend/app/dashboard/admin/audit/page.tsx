'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import api from '@/src/lib/axios';
import { useAuthStore } from '@/src/features/auth/store';
import { normalizeWorkspaceTimezone } from '@/src/lib/dateUtils';
import { isWorkspaceAdminRole } from '@/src/components/admin/userMeta';
import AuditEventsSection from '@/src/components/admin/AuditEventsSection';

export default function AuditLogsPage() {
  const router = useRouter();
  const authUser = useAuthStore((state) => state.user);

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
    userProfile?.role || authUser?.role,
    userProfile?.is_superuser,
    userProfile?.is_platform_admin
  );

  useEffect(() => {
    if (!profileLoading && !isAdmin) {
      router.replace('/dashboard');
    }
  }, [isAdmin, profileLoading, router]);

  const { data: workspaceSettings } = useQuery({
    queryKey: ['admin-workspace-settings'],
    queryFn: async () => {
      const res = await api.get('/admin/users/workspace/settings');
      return res.data;
    },
    enabled: isAdmin,
  });

  if (profileLoading || !isAdmin) {
    return null;
  }

  const isPlatformScope = Boolean(
    workspaceSettings?.is_platform_scope ?? userProfile?.is_platform_admin
  );
  const workspaceTimezone = normalizeWorkspaceTimezone(
    workspaceSettings?.timezone || userProfile?.timezone
  );

  return (
    <div className="w-full space-y-5 pb-12">
      <div className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg lg:text-xl font-bold text-slate-900 tracking-tight">
                Audit Events
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                  isPlatformScope
                    ? 'bg-purple-50 text-purple-700 border-purple-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                }`}
              >
                {isPlatformScope ? 'Platform Scope' : 'Workspace Isolated'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Search and filter authentication, role management, suspension, and export events.
            </p>
          </div>
        </div>
      </div>

      <AuditEventsSection workspaceTimezone={workspaceTimezone} />
    </div>
  );
}
