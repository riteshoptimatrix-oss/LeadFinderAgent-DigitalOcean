'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { useAuthStore } from '@/src/features/auth/store';
import { getErrorMessage } from '@/src/lib/utils';
import {
  WORKSPACE_TIMEZONE_OPTIONS,
  getTimezoneShortCode,
  normalizeWorkspaceTimezone,
} from '@/src/lib/dateUtils';
import UserDetailPanel from '@/components/admin/UserDetailPanel';
import CreateUserModal from '@/src/components/admin/CreateUserModal';
import EditUserModal from '@/src/components/admin/EditUserModal';
import DeleteUserDialog from '@/src/components/admin/DeleteUserDialog';
import DeactivateUserDialog from '@/src/components/admin/DeactivateUserDialog';
import RoleChangeModal from '@/src/components/admin/RoleChangeModal';
import UsersFilterBar from '@/src/components/admin/UsersFilterBar';
import AuditEventsSection from '@/src/components/admin/AuditEventsSection';
import {
  AVATAR_PALETTES,
  AdminUserRecord,
  PRIMARY_PILL_BUTTON_CLASS,
  formatUserDate,
  formatUserDateTime,
  formatUserDateTooltip,
  getPaginationPages,
  getUserId,
  getUserInitials,
  getUserPresenceMeta,
  getUserRoleKey,
  getUserRoleMeta,
  getUserStatusMeta,
  getUserStatusValue,
  isWorkspaceAdminRole,
} from '@/src/components/admin/userMeta';
import {
  Activity,
  Users,
  Plus,
  RefreshCw,
  MapPin,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  Eye,
  Pencil,
  UserX,
  UserCheck,
  Trash2,
  AlertCircle,
  RotateCcw,
  Shield,
  ShieldCheck,
  Globe,
  FileSearch,
} from 'lucide-react';
import { toast } from 'sonner';

export default function UserActivityPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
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

  const callerRole = String(userProfile?.role || authUser?.role || '').toUpperCase();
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

  // View Section Tabs (Users & Presence vs. Searchable Audit Events)
  const [activeSection, setActiveSection] = useState<'users' | 'audit'>('users');

  // Filters, View Mode & Pagination
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [presenceFilter, setPresenceFilter] = useState('ALL');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [updatingTimezone, setUpdatingTimezone] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Slide-over Activity Drawer & Modals State
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedUserForEdit, setSelectedUserForEdit] = useState<AdminUserRecord | null>(null);
  const [selectedUserForRole, setSelectedUserForRole] = useState<AdminUserRecord | null>(null);
  const [selectedUserForDelete, setSelectedUserForDelete] = useState<AdminUserRecord | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<AdminUserRecord | null>(null);
  const [updatingStatusUserId, setUpdatingStatusUserId] = useState<string | null>(null);

  // Row Action Menu State
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);
  const [rowMenuDirection, setRowMenuDirection] = useState<'down' | 'up'>('down');
  const rowMenuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openRowMenuId) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        rowMenuContainerRef.current &&
        !rowMenuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenRowMenuId(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenRowMenuId(null);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [openRowMenuId]);

  // Fetch Workspace Settings (Timezone & Tenant Scope)
  const { data: workspaceSettings, refetch: refetchWorkspace } = useQuery({
    queryKey: ['admin-workspace-settings'],
    queryFn: async () => {
      const res = await api.get('/admin/users/workspace/settings');
      return res.data;
    },
    enabled: isAdmin,
  });

  // Fetch Dashboard Activity Stats (strictly tenant-scoped on backend unless Platform Super-Admin)
  const {
    data: stats,
    isLoading: loadingStats,
    refetch: refetchStats,
    isRefetching: refetchingStats,
  } = useQuery({
    queryKey: ['admin-dashboard-stats'],
    queryFn: async () => {
      const res = await api.get('/admin/dashboard-stats');
      return res.data;
    },
    enabled: isAdmin,
    refetchInterval: 30000,
  });

  // Fetch Users
  const {
    data: usersData,
    isLoading: loadingUsers,
    isError: isUsersError,
    refetch: refetchUsers,
    isRefetching: refetchingUsers,
  } = useQuery({
    queryKey: [
      'admin-users',
      debouncedSearch,
      roleFilter,
      statusFilter,
      presenceFilter,
      page,
      limit,
    ],
    queryFn: async () => {
      const res = await api.get('/admin/users', {
        params: {
          skip: (page - 1) * limit,
          limit,
          search: debouncedSearch.trim() || undefined,
          role: roleFilter !== 'ALL' ? roleFilter : undefined,
          status: statusFilter !== 'ALL' ? statusFilter : undefined,
          presence: presenceFilter !== 'ALL' ? presenceFilter : undefined,
        },
      });
      return res.data;
    },
    enabled: isAdmin,
  });

  const isPlatformScope = Boolean(
    stats?.is_platform_scope ??
      usersData?.is_platform_scope ??
      workspaceSettings?.is_platform_scope ??
      userProfile?.is_platform_admin
  );

  const workspaceTimezone = normalizeWorkspaceTimezone(
    workspaceSettings?.timezone ||
      usersData?.workspace_timezone ||
      stats?.workspace_timezone ||
      userProfile?.timezone
  );

  const handleTimezoneChange = async (newTz: string) => {
    setUpdatingTimezone(true);
    try {
      await api.put('/admin/users/workspace/settings', { timezone: newTz });
      toast.success(`Workspace timezone updated to ${newTz}`);
      await Promise.all([
        refetchWorkspace(),
        refetchUsers(),
        refetchStats(),
        queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] }),
      ]);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to update workspace timezone.'));
    } finally {
      setUpdatingTimezone(false);
    }
  };

  const handleRefresh = () => {
    refetchStats();
    refetchUsers();
    refetchWorkspace();
  };

  const handleClearAllFilters = () => {
    setSearchTerm('');
    setDebouncedSearch('');
    setRoleFilter('ALL');
    setStatusFilter('ALL');
    setPresenceFilter('ALL');
    setPage(1);
  };

  const handleToggleRowMenu = (
    menuKey: string,
    triggerEl: HTMLButtonElement,
    containerEl: HTMLDivElement | null
  ) => {
    if (openRowMenuId === menuKey) {
      setOpenRowMenuId(null);
      return;
    }
    const rect = triggerEl.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    setRowMenuDirection(spaceBelow < 230 ? 'up' : 'down');
    rowMenuContainerRef.current = containerEl;
    setOpenRowMenuId(menuKey);
  };

  const handleUpdateAccountStatus = async (
    targetUser: AdminUserRecord,
    enable: boolean
  ) => {
    const targetId = getUserId(targetUser);
    if (!targetId) return;

    setUpdatingStatusUserId(targetId);
    try {
      await api.patch(`/admin/users/${targetId}/status`, {
        account_status: enable ? 'Enabled' : 'Suspended',
      });
      toast.success(
        enable
          ? `${targetUser.email} has been enabled.`
          : `${targetUser.email} has been suspended.`
      );
      setDeactivateTarget(null);
      refetchUsers();
      refetchStats();
      queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(
          err,
          enable ? 'Failed to enable user.' : 'Failed to suspend user.'
        )
      );
    } finally {
      setUpdatingStatusUserId(null);
    }
  };

  if (profileLoading || !isAdmin) {
    return null;
  }

  const usersList: AdminUserRecord[] = usersData?.items || [];
  const totalUsers: number = usersData?.total ?? usersList.length;
  const totalPages = Math.max(1, Math.ceil(totalUsers / limit));

  const currentAdminEmail = (authUser?.email || userProfile?.email || '')
    .toLowerCase()
    .trim();
  const currentAdminId = authUser?.id || userProfile?.id || userProfile?._id;

  const hasFiltersActive =
    Boolean(searchTerm.trim()) ||
    roleFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    presenceFilter !== 'ALL';

  const summaryCards = [
    {
      key: 'total',
      label: isPlatformScope ? 'Platform Users' : 'Workspace Users',
      value: stats?.total_users ?? totalUsers,
      dot: 'bg-blue-600',
      valueClass: 'text-slate-900',
      clickable: true,
    },
    {
      key: 'online',
      label: 'Online Now',
      value: stats?.online_users ?? 0,
      dot: 'bg-emerald-500 animate-pulse',
      valueClass: 'text-emerald-800',
      clickable: false,
    },
    {
      key: 'recent',
      label: 'Recently Active',
      value: stats?.recently_active_users ?? stats?.active_users_today ?? 0,
      dot: 'bg-sky-500',
      valueClass: 'text-sky-800',
      clickable: false,
    },
    {
      key: 'searches',
      label: isPlatformScope ? 'Platform Searches' : 'Workspace Searches',
      value: stats?.total_searches ?? 0,
      dot: 'bg-indigo-500',
      valueClass: 'text-indigo-800',
      clickable: false,
    },
    {
      key: 'leads',
      label: isPlatformScope ? 'Platform Leads' : 'Workspace Leads',
      value: stats?.total_leads ?? 0,
      dot: 'bg-teal-500',
      valueClass: 'text-teal-800',
      clickable: false,
    },
    {
      key: 'ai',
      label: 'AI Analyses',
      value: stats?.total_ai_analyses ?? 0,
      dot: 'bg-amber-500',
      valueClass: 'text-amber-800',
      clickable: false,
    },
  ];

  const renderRowActionMenu = (
    u: AdminUserRecord,
    userId: string,
    menuScope: 'table' | 'grid' | 'mobile',
    isCurrentAdmin: boolean,
    roleKey: string,
    isEnabled: boolean
  ) => {
    const menuKey = `${menuScope}:${userId}`;
    const isOpen = openRowMenuId === menuKey;
    const isProtectedOwner = roleKey === 'OWNER' && !isPlatformScope && callerRole !== 'OWNER';
    const isSelfOrPlatform = isCurrentAdmin || roleKey === 'SUPER_ADMIN';
    const isStatusBusy = updatingStatusUserId === userId;

    return (
      <div
        className="relative"
        ref={isOpen ? rowMenuContainerRef : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          aria-label={`More actions for ${u.full_name || u.email}`}
          aria-haspopup="menu"
          aria-expanded={isOpen}
          onClick={(e) =>
            handleToggleRowMenu(
              menuKey,
              e.currentTarget,
              e.currentTarget.parentElement as HTMLDivElement | null
            )
          }
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
        >
          <MoreHorizontal className="w-4 h-4" />
        </button>

        {isOpen && (
          <div
            role="menu"
            className={`absolute right-0 w-48 bg-white border border-slate-200 rounded-xl shadow-lg p-1 z-40 text-left animate-in fade-in zoom-in-95 duration-100 ${
              rowMenuDirection === 'up' ? 'bottom-full mb-1' : 'top-full mt-1'
            }`}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpenRowMenuId(null);
                setSelectedUserId(userId);
              }}
              className="w-full text-left px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <span>View Activity</span>
            </button>

            {!isProtectedOwner && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenRowMenuId(null);
                    setSelectedUserForEdit(u);
                  }}
                  className="w-full text-left px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                  <span>Edit User</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenRowMenuId(null);
                    setSelectedUserForRole(u);
                  }}
                  className="w-full text-left px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
                >
                  <Shield className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                  <span>Change Role</span>
                </button>
              </>
            )}

            {!isSelfOrPlatform && !isProtectedOwner && (
              <>
                <hr className="my-1 border-slate-100" />
                {isEnabled ? (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isStatusBusy}
                    onClick={() => {
                      setOpenRowMenuId(null);
                      setDeactivateTarget(u);
                    }}
                    className="w-full text-left px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-50 rounded-lg flex items-center gap-2 cursor-pointer disabled:opacity-40"
                  >
                    <UserX className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                    <span>Suspend</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isStatusBusy}
                    onClick={() => {
                      setOpenRowMenuId(null);
                      handleUpdateAccountStatus(u, true);
                    }}
                    className="w-full text-left px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 rounded-lg flex items-center gap-2 cursor-pointer disabled:opacity-40"
                  >
                    <UserCheck className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                    <span>Enable</span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenRowMenuId(null);
                    setSelectedUserForDelete(u);
                  }}
                  className="w-full text-left px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-lg flex items-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 text-rose-600" aria-hidden="true" />
                  <span>Delete</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="w-full space-y-5 pb-12">
      {/* TOP HEADER (Matches Leads Page & Mail Sender) */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg lg:text-xl font-bold text-slate-900 tracking-tight">
                User Activity
              </h1>
              <span className="inline-flex items-center gap-1.5 bg-slate-50/80 border border-slate-200/80 rounded-full px-3 py-1 text-xs font-semibold text-slate-700">
                <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                {(stats?.total_users ?? totalUsers).toLocaleString()} Users
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                  isPlatformScope
                    ? 'bg-purple-50 text-purple-700 border-purple-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                }`}
              >
                <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                {isPlatformScope ? 'Platform Scope · All Tenants' : 'Workspace Scope · Tenant Isolated'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Monitor account access, live session presence, workspace activity, and audit events ({getTimezoneShortCode(workspaceTimezone)}).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-end">
          {/* Workspace Timezone Selector */}
          <div className="inline-flex items-center gap-1.5 bg-slate-50/80 border border-slate-200/80 rounded-full px-3 py-1.5 text-xs">
            <Globe className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            <label htmlFor="workspace-timezone-select" className="sr-only">
              Workspace Timezone
            </label>
            <select
              id="workspace-timezone-select"
              disabled={updatingTimezone}
              value={workspaceTimezone}
              onChange={(e) => handleTimezoneChange(e.target.value)}
              className="bg-transparent font-semibold text-slate-700 outline-none cursor-pointer disabled:opacity-50"
            >
              {WORKSPACE_TIMEZONE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-slate-50/80 text-slate-700 hover:text-slate-900 border border-slate-200/80 hover:bg-slate-100 transition-all cursor-pointer"
            title="Refresh user activity"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-slate-500 ${
                refetchingUsers || refetchingStats ? 'animate-spin text-blue-600' : ''
              }`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => setIsCreateOpen(true)}
            className={PRIMARY_PILL_BUTTON_CLASS}
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add User</span>
          </button>
        </div>
      </div>

      {/* ACTIVITY SUMMARY CARDS */}
      <section aria-label="User activity summary" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {summaryCards.map((card) =>
          card.clickable ? (
            <button
              key={card.key}
              type="button"
              onClick={() => {
                setActiveSection('users');
                setRoleFilter('ALL');
                setStatusFilter('ALL');
                setPresenceFilter('ALL');
                setPage(1);
              }}
              title="Show all scoped users"
              className={`text-left rounded-xl border px-3.5 py-2.5 transition-all cursor-pointer shadow-2xs hover:shadow-xs ${
                roleFilter === 'ALL' && statusFilter === 'ALL' && presenceFilter === 'ALL'
                  ? 'ring-2 ring-blue-500/25 border-blue-400 bg-blue-50/30'
                  : 'border-slate-200 bg-white text-slate-900 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500 truncate">
                  {card.label}
                </span>
                <span className={`w-2 h-2 rounded-full shrink-0 ${card.dot}`} />
              </div>
              <div className={`mt-1 text-lg font-bold tracking-tight tabular-nums ${card.valueClass}`}>
                {loadingStats && stats === undefined
                  ? '—'
                  : Number(card.value || 0).toLocaleString()}
              </div>
            </button>
          ) : (
            <div
              key={card.key}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500 truncate">
                  {card.label}
                </span>
                <span className={`w-2 h-2 rounded-full shrink-0 ${card.dot}`} />
              </div>
              <div className={`mt-1 text-lg font-bold tracking-tight tabular-nums ${card.valueClass}`}>
                {loadingStats ? '—' : Number(card.value || 0).toLocaleString()}
              </div>
            </div>
          )
        )}
      </section>

      {/* SECTION TABS (Mail Sender Pill Navigation Style: Users & Presence | Audit Events) */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-1.5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] inline-flex items-center gap-1">
        <button
          type="button"
          onClick={() => setActiveSection('users')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
            activeSection === 'users'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <Users className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Users &amp; Live Presence</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('audit')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
            activeSection === 'audit'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <FileSearch className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Audit Events</span>
        </button>
      </div>

      {activeSection === 'audit' ? (
        <AuditEventsSection workspaceTimezone={workspaceTimezone} tenantUsers={usersList} />
      ) : (
        <>
          {/* SEARCH & FILTER BAR */}
          <UsersFilterBar
            searchTerm={searchTerm}
            onSearchChange={(val) => {
              setSearchTerm(val);
              setPage(1);
            }}
            roleFilter={roleFilter}
            onRoleFilterChange={(val) => {
              setRoleFilter(val);
              setPage(1);
            }}
            statusFilter={statusFilter}
            onStatusFilterChange={(val) => {
              setStatusFilter(val);
              setPage(1);
            }}
            presenceFilter={presenceFilter}
            onPresenceFilterChange={(val) => {
              setPresenceFilter(val);
              setPage(1);
            }}
            showPlatformRoles={isPlatformScope}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            totalUsers={totalUsers}
            visibleCount={usersList.length}
            isLoading={loadingUsers}
            onClearAll={handleClearAllFilters}
          />

          {/* MAIN CONTENT */}
          {loadingUsers ? (
            viewMode === 'list' ? (
              <div className="bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden">
                <div className="hidden md:block">
                  <div className="bg-slate-50/95 border-b border-slate-200 px-4 py-3 grid grid-cols-7 gap-4">
                    {Array.from({ length: 7 }).map((_, i) => (
                      <div key={i} className="h-3 bg-slate-200/80 rounded animate-pulse" />
                    ))}
                  </div>
                  <div className="divide-y divide-slate-100">
                    {Array.from({ length: 6 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="px-4 py-4 grid grid-cols-7 gap-4 items-center animate-pulse"
                      >
                        <div className="col-span-2 flex items-center gap-3">
                          <div className="w-9 h-9 rounded-lg bg-slate-200/80 shrink-0" />
                          <div className="space-y-1.5 flex-1">
                            <div className="h-3.5 bg-slate-200/80 rounded w-32" />
                            <div className="h-2.5 bg-slate-100 rounded w-44" />
                          </div>
                        </div>
                        <div className="h-5 bg-slate-200/70 rounded-full w-16" />
                        <div className="h-5 bg-slate-200/70 rounded-full w-20" />
                        <div className="h-5 bg-slate-200/70 rounded-full w-20" />
                        <div className="h-3 bg-slate-200/70 rounded w-24" />
                        <div className="h-7 bg-slate-200/70 rounded-lg w-24 ml-auto" />
                      </div>
                    ))}
                  </div>
                </div>
                <div className="md:hidden p-4 space-y-3">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-28 rounded-xl border border-slate-200 bg-slate-50/60 animate-pulse"
                    />
                  ))}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 animate-pulse">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-48 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
                  />
                ))}
              </div>
            )
          ) : isUsersError ? (
            <div className="flex flex-col items-center justify-center py-20 bg-white rounded-2xl border border-rose-200 shadow-2xs text-center px-4">
              <AlertCircle className="w-11 h-11 text-rose-400 mb-3" aria-hidden="true" />
              <h3 className="text-base font-bold text-slate-800">Unable to load user activity</h3>
              <p className="text-sm text-slate-500 mt-1 max-w-sm">
                Something went wrong while fetching users. Please try again.
              </p>
              <button
                type="button"
                onClick={handleRefresh}
                className="mt-4 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-full text-xs font-semibold transition-colors cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : usersList.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 bg-white rounded-2xl border border-slate-200 shadow-2xs text-center px-4">
              <Users className="w-12 h-12 text-slate-300 mb-3" aria-hidden="true" />
              <h3 className="text-base font-bold text-slate-800">No users found</h3>
              <p className="text-sm text-slate-400 mt-1 max-w-xs">
                {hasFiltersActive
                  ? 'Try adjusting your search query or clearing your active filters.'
                  : 'Click "+ Add User" to add the first user account.'}
              </p>
              {hasFiltersActive ? (
                <button
                  type="button"
                  onClick={handleClearAllFilters}
                  className="mt-4 px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-full text-xs font-bold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Clear All Filters</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(true)}
                  className={`mt-4 ${PRIMARY_PILL_BUTTON_CLASS}`}
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add User</span>
                </button>
              )}
            </div>
          ) : (
            <>
              {/* DESKTOP TABLE VIEW */}
              {viewMode === 'list' ? (
                <div className="hidden md:block bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-visible">
                  <div
                    tabIndex={0}
                    role="region"
                    aria-label="User activity table"
                    className="w-full overflow-x-auto rounded-2xl focus:outline-none"
                  >
                    <table className="w-full min-w-[980px] text-left border-separate border-spacing-0">
                      <caption className="sr-only">
                        Workspace users, account status, live presence, and activity timestamps
                      </caption>
                      <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                        <tr>
                          <th scope="col" className="px-4 py-3 border-b border-slate-200 rounded-tl-2xl">
                            User
                          </th>
                          <th scope="col" className="px-3 py-3 border-b border-slate-200">
                            Role
                          </th>
                          <th scope="col" className="px-3 py-3 border-b border-slate-200">
                            Account
                          </th>
                          <th scope="col" className="px-3 py-3 border-b border-slate-200">
                            Live Activity
                          </th>
                          <th scope="col" className="px-3 py-3 border-b border-slate-200">
                            Company &amp; Location
                          </th>
                          <th scope="col" className="px-3 py-3 border-b border-slate-200">
                            Registered &amp; Last Login
                          </th>
                          <th scope="col" className="px-4 py-3 text-right border-b border-slate-200 rounded-tr-2xl">
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {usersList.map((u, idx) => {
                          const userId = getUserId(u);
                          const isCurrentAdmin =
                            String(userId) === String(currentAdminId) ||
                            (Boolean(currentAdminEmail) &&
                              (u.email || '').toLowerCase().trim() === currentAdminEmail);
                          const initial = getUserInitials(u);
                          const palette = AVATAR_PALETTES[idx % AVATAR_PALETTES.length];
                          const roleKey = getUserRoleKey(u);
                          const roleMeta = getUserRoleMeta(u.role);
                          const statusVal = getUserStatusValue(u);
                          const statusMeta = getUserStatusMeta(statusVal);
                          const presenceMeta = getUserPresenceMeta(u);
                          const isEnabled = statusVal === 'Enabled';
                          const isPanelOpen = selectedUserId === userId;

                          return (
                            <tr
                              key={userId}
                              onClick={() => setSelectedUserId(userId)}
                              className={`group transition-colors cursor-pointer ${
                                isPanelOpen ? 'bg-blue-50/60' : 'hover:bg-slate-50/80'
                              }`}
                            >
                              {/* 1. User + Live Presence Dot */}
                              <td className="px-4 py-3 align-middle">
                                <div className="flex items-center gap-3">
                                  <div className="relative shrink-0">
                                    <div
                                      className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs border ${palette}`}
                                    >
                                      {initial}
                                    </div>
                                    <span
                                      title={`${presenceMeta.label} · Last active: ${presenceMeta.relativeLabel}`}
                                      className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-white ${presenceMeta.dotClass}`}
                                    />
                                  </div>
                                  <div className="min-w-0 flex-1 max-w-[210px]">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-semibold text-slate-900 text-sm leading-snug group-hover:text-blue-700 transition-colors truncate">
                                        {u.full_name || 'Unnamed User'}
                                      </span>
                                      {isCurrentAdmin && (
                                        <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                                          You
                                        </span>
                                      )}
                                    </div>
                                    <span className="text-xs text-slate-500 block truncate">
                                      {u.email}
                                    </span>
                                  </div>
                                </div>
                              </td>

                              {/* 2. Role */}
                              <td className="px-3 py-3 align-middle whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${roleMeta.badgeClass}`}
                                >
                                  {roleMeta.label}
                                </span>
                              </td>

                              {/* 3. Account Status (Permitted / Suspended / Invited) */}
                              <td className="px-3 py-3 align-middle whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${statusMeta.badgeClass}`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusMeta.dotClass}`}
                                  />
                                  <span>{statusMeta.label}</span>
                                </span>
                              </td>

                              {/* 4. Live Presence / Activity */}
                              <td className="px-3 py-3 align-middle whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${presenceMeta.badgeClass}`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${presenceMeta.dotClass}`}
                                  />
                                  <span>{presenceMeta.label}</span>
                                </span>
                                <div className="text-[11px] text-slate-400 mt-1">
                                  Active: {presenceMeta.relativeLabel}
                                </div>
                              </td>

                              {/* 5. Company & Location */}
                              <td className="px-3 py-3 align-middle">
                                <div className="text-xs font-medium text-slate-800 truncate max-w-[160px]">
                                  {u.company_name || <span className="text-slate-400">—</span>}
                                </div>
                                <div className="flex items-center gap-1 text-[11px] text-slate-500 mt-0.5 truncate max-w-[160px]">
                                  <MapPin className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                                  <span className="truncate">
                                    {[u.state, u.country].filter(Boolean).join(', ') || (
                                      <span className="text-slate-400">Not specified</span>
                                    )}
                                  </span>
                                </div>
                              </td>

                              {/* 6. Registered & Last Login (Timezone Normalized) */}
                              <td className="px-3 py-3 align-middle text-xs whitespace-nowrap">
                                <div
                                  className="font-medium text-slate-800"
                                  title={formatUserDateTooltip(u.last_login, workspaceTimezone)}
                                >
                                  {formatUserDateTime(u.last_login, 'Never', workspaceTimezone)}
                                </div>
                                <div
                                  className="text-[11px] text-slate-400 mt-0.5"
                                  title={formatUserDateTooltip(u.created_at, workspaceTimezone)}
                                >
                                  Joined {formatUserDate(u.created_at, '—', workspaceTimezone)}
                                </div>
                              </td>

                              {/* 7. Actions */}
                              <td
                                className="px-4 py-3 align-middle text-right relative whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center justify-end gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedUserId(userId)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50/70 hover:bg-blue-100 text-[11px] font-semibold text-blue-700 transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    <Eye className="w-3 h-3" aria-hidden="true" />
                                    <span>View Activity</span>
                                  </button>
                                  {renderRowActionMenu(
                                    u,
                                    userId,
                                    'table',
                                    isCurrentAdmin,
                                    roleKey,
                                    isEnabled
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                /* DESKTOP GRID VIEW */
                <div className="hidden md:grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {usersList.map((u, idx) => {
                    const userId = getUserId(u);
                    const isCurrentAdmin =
                      String(userId) === String(currentAdminId) ||
                      (Boolean(currentAdminEmail) &&
                        (u.email || '').toLowerCase().trim() === currentAdminEmail);
                    const initial = getUserInitials(u);
                    const palette = AVATAR_PALETTES[idx % AVATAR_PALETTES.length];
                    const roleKey = getUserRoleKey(u);
                    const roleMeta = getUserRoleMeta(u.role);
                    const statusVal = getUserStatusValue(u);
                    const statusMeta = getUserStatusMeta(statusVal);
                    const presenceMeta = getUserPresenceMeta(u);
                    const isEnabled = statusVal === 'Enabled';

                    return (
                      <div
                        key={userId}
                        onClick={() => setSelectedUserId(userId)}
                        className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs hover:shadow-md hover:border-blue-300 transition-all cursor-pointer flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${roleMeta.badgeClass}`}
                              >
                                {roleMeta.label}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${statusMeta.badgeClass}`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                                {statusMeta.label}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${presenceMeta.badgeClass}`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${presenceMeta.dotClass}`} />
                                {presenceMeta.label}
                              </span>
                            </div>
                            {renderRowActionMenu(u, userId, 'grid', isCurrentAdmin, roleKey, isEnabled)}
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="relative shrink-0">
                              <div
                                className={`w-11 h-11 rounded-xl flex items-center justify-center font-bold text-sm border ${palette}`}
                              >
                                {initial}
                              </div>
                              <span
                                title={`${presenceMeta.label} · Last active: ${presenceMeta.relativeLabel}`}
                                className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full ring-2 ring-white ${presenceMeta.dotClass}`}
                              />
                            </div>
                            <div className="min-w-0">
                              <h3 className="font-bold text-slate-900 truncate text-base">
                                {u.full_name || 'Unnamed User'}
                              </h3>
                              <p className="text-xs text-slate-500 truncate">{u.email}</p>
                            </div>
                          </div>

                          <div className="text-xs text-slate-600 flex items-center gap-1.5 truncate">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                            <span className="truncate">
                              {[u.company_name, u.state, u.country].filter(Boolean).join(' · ') ||
                                'No company or location'}
                            </span>
                          </div>
                        </div>

                        <div
                          className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span
                            className="text-[11px] text-slate-500"
                            title={formatUserDateTooltip(u.last_login, workspaceTimezone)}
                          >
                            Last login:{' '}
                            <strong className="text-slate-700 font-semibold">
                              {formatUserDateTime(u.last_login, 'Never', workspaceTimezone)}
                            </strong>
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedUserId(userId)}
                            className="px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold cursor-pointer"
                          >
                            View Activity
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* MOBILE CARD VIEW */}
              <div className="md:hidden space-y-3">
                {usersList.map((u, idx) => {
                  const userId = getUserId(u);
                  const isCurrentAdmin =
                    String(userId) === String(currentAdminId) ||
                    (Boolean(currentAdminEmail) &&
                      (u.email || '').toLowerCase().trim() === currentAdminEmail);
                  const initial = getUserInitials(u);
                  const palette = AVATAR_PALETTES[idx % AVATAR_PALETTES.length];
                  const roleKey = getUserRoleKey(u);
                  const roleMeta = getUserRoleMeta(u.role);
                  const statusVal = getUserStatusValue(u);
                  const statusMeta = getUserStatusMeta(statusVal);
                  const presenceMeta = getUserPresenceMeta(u);
                  const isEnabled = statusVal === 'Enabled';

                  return (
                    <div
                      key={userId}
                      onClick={() => setSelectedUserId(userId)}
                      className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 shadow-2xs active:bg-slate-50 cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div
                            className={`w-9 h-9 rounded-lg flex items-center justify-center font-bold text-xs border ${palette} shrink-0`}
                          >
                            {initial}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-slate-900 text-sm truncate">
                                {u.full_name || 'Unnamed User'}
                              </span>
                              {isCurrentAdmin && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                  You
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 truncate mt-0.5">{u.email}</div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${presenceMeta.badgeClass}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${presenceMeta.dotClass}`} />
                            {presenceMeta.label}
                          </span>
                          {renderRowActionMenu(u, userId, 'mobile', isCurrentAdmin, roleKey, isEnabled)}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${roleMeta.badgeClass}`}
                        >
                          {roleMeta.label}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${statusMeta.badgeClass}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                          {statusMeta.label}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="truncate">{u.company_name || 'No company'}</span>
                      </div>

                      <div
                        className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="text-slate-500">
                          Last login: {formatUserDateTime(u.last_login, 'Never', workspaceTimezone)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedUserId(userId)}
                          className="px-3 py-1 rounded-lg bg-blue-50 text-blue-700 font-semibold cursor-pointer"
                        >
                          View Activity
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* PAGINATION BAR */}
          {totalUsers > 0 && (
            <div className="flex flex-col sm:flex-row justify-between items-center px-5 py-3.5 bg-white border border-slate-200/70 rounded-2xl gap-4 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
              <span className="text-xs font-medium text-slate-500">
                Showing{' '}
                <span className="font-bold text-slate-800">
                  {totalUsers === 0 ? 0 : (page - 1) * limit + 1}
                </span>{' '}
                to{' '}
                <span className="font-bold text-slate-800">
                  {Math.min(page * limit, totalUsers)}
                </span>{' '}
                of{' '}
                <span className="font-bold text-slate-800">{totalUsers.toLocaleString()}</span>{' '}
                users
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous Page"
                  className="w-8 h-8 flex items-center justify-center rounded-full border border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:hover:bg-white transition-all text-xs cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                {getPaginationPages(page - 1, totalPages).map((item, idx) => {
                  if (typeof item === 'string') {
                    return (
                      <span
                        key={`ellipsis-${idx}`}
                        className="w-8 h-8 flex items-center justify-center text-xs font-semibold text-slate-400 select-none"
                      >
                        ...
                      </span>
                    );
                  }
                  const targetPage = item + 1;
                  const isActive = targetPage === page;
                  return (
                    <button
                      key={targetPage}
                      type="button"
                      onClick={() => setPage(targetPage)}
                      aria-current={isActive ? 'page' : undefined}
                      className={`w-8 h-8 rounded-full text-xs font-bold transition-all cursor-pointer ${
                        isActive
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'bg-white border border-slate-200/80 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {targetPage}
                    </button>
                  );
                })}

                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  aria-label="Next Page"
                  className="w-8 h-8 flex items-center justify-center rounded-full border border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:hover:bg-white transition-all text-xs cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>Show</span>
                <select
                  aria-label="Users per page"
                  value={limit}
                  onChange={(e) => {
                    setLimit(Number(e.target.value));
                    setPage(1);
                  }}
                  className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 outline-none cursor-pointer"
                >
                  <option value="10">10</option>
                  <option value="20">20</option>
                  <option value="50">50</option>
                </select>
                <span>per page</span>
              </div>
            </div>
          )}
        </>
      )}

      {/* Slide-over Activity Drawer */}
      {selectedUserId && (
        <UserDetailPanel
          userId={selectedUserId}
          workspaceTimezone={workspaceTimezone}
          onClose={() => setSelectedUserId(null)}
        />
      )}

      {/* User Management & Role Modals */}
      <CreateUserModal
        isOpen={isCreateOpen}
        isPlatformScope={isPlatformScope}
        callerRole={callerRole}
        onClose={() => setIsCreateOpen(false)}
        onSuccess={() => {
          refetchUsers();
          refetchStats();
          queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
        }}
      />

      <EditUserModal
        user={selectedUserForEdit}
        isOpen={!!selectedUserForEdit}
        isPlatformScope={isPlatformScope}
        callerRole={callerRole}
        onClose={() => setSelectedUserForEdit(null)}
        onSuccess={() => {
          refetchUsers();
          refetchStats();
          queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
        }}
      />

      <RoleChangeModal
        user={selectedUserForRole}
        isPlatformScope={isPlatformScope}
        callerRole={callerRole}
        onClose={() => setSelectedUserForRole(null)}
        onSuccess={() => {
          refetchUsers();
          refetchStats();
          queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
        }}
      />

      <DeleteUserDialog
        user={selectedUserForDelete}
        isOpen={!!selectedUserForDelete}
        onClose={() => setSelectedUserForDelete(null)}
        onSuccess={() => {
          refetchUsers();
          refetchStats();
          queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
        }}
      />

      <DeactivateUserDialog
        user={deactivateTarget}
        isLoading={Boolean(updatingStatusUserId)}
        onClose={() => setDeactivateTarget(null)}
        onConfirm={(target) => handleUpdateAccountStatus(target, false)}
      />
    </div>
  );
}
