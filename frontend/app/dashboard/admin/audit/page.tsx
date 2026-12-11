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
import { PageHeader } from '@/src/components/common/PageHeader';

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
      <PageHeader
        breadcrumbs={[
          { label: 'Admin', href: '#' },
          { label: 'Audit Events' },
        ]}
        title={
          <span className="inline-flex items-center gap-2.5 flex-wrap">
            <span>Audit Events</span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border tracking-normal ${
                isPlatformScope
                  ? 'bg-purple-50 text-purple-700 border-purple-200'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
              }`}
            >
              {isPlatformScope ? 'Platform Scope' : 'Workspace Isolated'}
            </span>
          </span>
        }
        description="Search and filter authentication, role management, suspension, and export events."
      />

      <AuditEventsSection workspaceTimezone={workspaceTimezone} />
    </div>
  );
}
