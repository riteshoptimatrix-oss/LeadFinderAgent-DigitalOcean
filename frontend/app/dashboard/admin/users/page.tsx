'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { useAuthStore } from '@/src/features/auth/store';
import { queryClient } from '@/src/lib/queryClient';
import { getErrorMessage } from '@/src/lib/utils';
import {
  WORKSPACE_TIMEZONE_OPTIONS,
  getTimezoneShortCode,
  normalizeWorkspaceTimezone,
} from '@/src/lib/dateUtils';
import CreateUserModal from '@/src/components/admin/CreateUserModal';
import EditUserModal from '@/src/components/admin/EditUserModal';
import UserDetailsModal from '@/src/components/admin/UserDetailsModal';
import DeleteUserDialog from '@/src/components/admin/DeleteUserDialog';
import DeactivateUserDialog from '@/src/components/admin/DeactivateUserDialog';
import RoleChangeModal from '@/src/components/admin/RoleChangeModal';
import EasyAdServerConfigModal from '@/src/components/admin/EasyAdServerConfigModal';
import TrialActionModal from '@/src/components/admin/TrialActionModal';
import TrialSettingsModal from '@/src/components/admin/TrialSettingsModal';
import CreditManagementModal from '@/src/components/admin/CreditManagementModal';
import UsersFilterBar from '@/src/components/admin/UsersFilterBar';
import {
  AVATAR_PALETTES,
  AdminUserRecord,
  PRIMARY_PILL_BUTTON_CLASS,
  formatTrialRemaining,
  formatUserDate,
  formatUserDateTime,
  formatUserDateTooltip,
  getPaginationPages,
  getTrialStatusMeta,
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
  Users,
  Plus,
  RefreshCw,
  Pencil,
  Trash2,
  LogIn,
  MapPin,
  ChevronLeft,
  ChevronRight,
  Compass,
  Send,
  Key,
  MoreHorizontal,
  AlertCircle,
  RotateCcw,
  UserX,
  UserCheck,
  Eye,
  Mail,
  MessageSquare,
  Shield,
  ShieldCheck,
  Globe,
  Unlock,
  Lock,
  Clock,
  Coins,
  Infinity as InfinityIcon,
  Sliders,
} from 'lucide-react';
import { toast } from 'sonner';

export default function AdminUsersPage() {
  const router = useRouter();
  const rqClient = useQueryClient();
  const authUser = useAuthStore((state) => state.user);

  // Check admin privileges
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

  // Filters, View Mode & Pagination State
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [trialFilter, setTrialFilter] = useState('ALL');
  const [presenceFilter, setPresenceFilter] = useState('ALL');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [updatingTimezone, setUpdatingTimezone] = useState(false);

  // Debounce search input cleanly (Matches Leads Page)
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Modals & Drawers state
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedUserForEdit, setSelectedUserForEdit] = useState<AdminUserRecord | null>(null);
  const [selectedUserForRole, setSelectedUserForRole] = useState<AdminUserRecord | null>(null);
  const [trialActionTarget, setTrialActionTarget] = useState<{
    user: AdminUserRecord;
    mode: 'unlock' | 'lock';
  } | null>(null);
  const [isSubmittingTrialAction, setIsSubmittingTrialAction] = useState(false);
  const [isTrialSettingsOpen, setIsTrialSettingsOpen] = useState(false);
  const [creditTargetUser, setCreditTargetUser] = useState<AdminUserRecord | null>(null);
  const [selectedUserIdForView, setSelectedUserIdForView] = useState<string | null>(null);
  const [selectedUserForDelete, setSelectedUserForDelete] = useState<AdminUserRecord | null>(null);
  const [easyAdServerUser, setEasyAdServerUser] = useState<AdminUserRecord | null>(null);
  const [isEasyAdServerModalOpen, setIsEasyAdServerModalOpen] = useState(false);
  const [deactivateTarget, setDeactivateTarget] = useState<AdminUserRecord | null>(null);

  // Action states
  const [isImpersonatingId, setIsImpersonatingId] = useState<string | null>(null);
  const [togglingUserId, setTogglingUserId] = useState<string | null>(null);
  const [updatingStatusUserId, setUpdatingStatusUserId] = useState<string | null>(null);

  // Row action menu state + viewport-aware direction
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

  useEffect(() => {
    if (!deactivateTarget) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !updatingStatusUserId) {
        setDeactivateTarget(null);
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [deactivateTarget, updatingStatusUserId]);

  // Query workspace settings
  const { data: workspaceSettings, refetch: refetchWorkspace } = useQuery({
    queryKey: ['admin-workspace-settings'],
    queryFn: async () => {
      const res = await api.get('/admin/users/workspace/settings');
      return res.data;
    },
    enabled: isAdmin,
  });

  // Query users
  const {
    data: usersData,
    isLoading: loadingUsers,
    isError: isUsersError,
    refetch: refetchUsers,
    isRefetching,
  } = useQuery({
    queryKey: [
      'admin-users-list',
      debouncedSearch,
      roleFilter,
      statusFilter,
      trialFilter,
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
          trial_status: trialFilter !== 'ALL' ? trialFilter : undefined,
          presence: presenceFilter !== 'ALL' ? presenceFilter : undefined,
        },
      });
      return res.data;
    },
    enabled: isAdmin,
  });

  // Query stats
  const {
    data: statsData,
    isLoading: loadingStats,
    refetch: refetchStats,
  } = useQuery({
    queryKey: ['admin-users-stats'],
    queryFn: async () => {
      const res = await api.get('/admin/dashboard-stats');
      return res.data;
    },
    enabled: isAdmin,
  });

  const isPlatformScope = Boolean(
    statsData?.is_platform_scope ??
      usersData?.is_platform_scope ??
      workspaceSettings?.is_platform_scope ??
      userProfile?.is_platform_admin
  );

  const workspaceTimezone = normalizeWorkspaceTimezone(
    workspaceSettings?.timezone ||
      usersData?.workspace_timezone ||
      statsData?.workspace_timezone ||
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
        rqClient.invalidateQueries({ queryKey: ['admin-audit-logs'] }),
      ]);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to update workspace timezone.'));
    } finally {
      setUpdatingTimezone(false);
    }
  };

  const handleRefresh = () => {
    refetchUsers();
    refetchStats();
    refetchWorkspace();
  };

  const handleClearAllFilters = () => {
    setSearchTerm('');
    setDebouncedSearch('');
    setRoleFilter('ALL');
    setStatusFilter('ALL');
    setTrialFilter('ALL');
    setPresenceFilter('ALL');
    setPage(1);
  };

  const handleTrialActionConfirm = async (
    targetUser: AdminUserRecord,
    mode: 'unlock' | 'lock',
    reason: string
  ) => {
    const targetId = getUserId(targetUser);
    if (!targetId) return;
    setIsSubmittingTrialAction(true);
    try {
      await api.post(`/admin/users/${targetId}/${mode}`, {
        reason: reason.trim() || undefined,
      });
      toast.success(
        mode === 'unlock'
          ? `${targetUser.email} has been unlocked and restored to active access.`
          : `${targetUser.email} has been locked.`
      );
      setTrialActionTarget(null);
      refetchUsers();
      refetchStats();
      rqClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(err, mode === 'unlock' ? 'Failed to unlock user.' : 'Failed to lock user.')
      );
    } finally {
      setIsSubmittingTrialAction(false);
    }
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

  // Impersonate (Login as User) Handler
  const handleImpersonate = async (targetUser: AdminUserRecord) => {
    const targetId = getUserId(targetUser);
    if (!targetId) return;

    try {
      setIsImpersonatingId(targetId);

      // 1. Backup current Admin credentials in localStorage
      const currentAccessToken =
        localStorage.getItem('access_token') || sessionStorage.getItem('access_token');
      const currentRefreshToken =
        localStorage.getItem('refresh_token') || sessionStorage.getItem('refresh_token');
      const currentAdminUser = useAuthStore.getState().user;

      if (!currentAccessToken) {
        toast.error('Unable to verify current admin session.');
        return;
      }

      localStorage.setItem('admin_backup_access_token', currentAccessToken);
      if (currentRefreshToken) {
        localStorage.setItem('admin_backup_refresh_token', currentRefreshToken);
      }
      localStorage.setItem('admin_backup_user', JSON.stringify(currentAdminUser));
      localStorage.setItem('is_impersonating', 'true');
      localStorage.setItem('impersonated_target_email', targetUser.email);

      // 2. Request impersonation tokens from backend
      const res = await api.post(`/admin/users/${targetId}/impersonate`);

      if (res.data?.success && res.data?.access_token) {
        const { access_token, refresh_token, user } = res.data;

        // 3. Update auth store and browser storage with impersonated user credentials
        useAuthStore.getState().login(
          {
            id: user.id || user._id,
            email: user.email,
            role: user.role || 'USER',
          },
          access_token,
          refresh_token,
          true
        );

        // 4. Clear cached queries so user data loads fresh
        queryClient.clear();

        toast.success(
          `Access granted! You are now viewing the workspace as ${targetUser.email}`
        );

        // 5. Navigate to Dashboard as that user
        window.location.href = '/dashboard';
      } else {
        throw new Error(res.data?.detail || 'Failed to switch to user account.');
      }
    } catch (err: unknown) {
      localStorage.removeItem('is_impersonating');
      localStorage.removeItem('impersonated_target_email');
      localStorage.removeItem('admin_backup_access_token');
      localStorage.removeItem('admin_backup_refresh_token');
      localStorage.removeItem('admin_backup_user');

      toast.error(getErrorMessage(err, 'Failed to impersonate user.'));
    } finally {
      setIsImpersonatingId(null);
    }
  };

  const handleOpenEasyAdServerConfig = (u: AdminUserRecord) => {
    setEasyAdServerUser(u);
    setIsEasyAdServerModalOpen(true);
  };

  const handleToggleAutoLeadFinder = async (targetId: string) => {
    setTogglingUserId(targetId);
    try {
      const res = await api.patch(`/admin/users/${targetId}/toggle-auto-leadfinder`);
      toast.success(res.data?.message || 'Auto LeadFinder access updated!');
      refetchUsers();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to update Auto LeadFinder access'));
    } finally {
      setTogglingUserId(null);
    }
  };

  const handleToggleEasyAdServer = async (
    targetId: string,
    targetUser: AdminUserRecord
  ) => {
    if (!targetUser.easyadserver_access) {
      handleOpenEasyAdServerConfig(targetUser);
      return;
    }

    setTogglingUserId(targetId);
    try {
      const res = await api.patch(`/admin/users/${targetId}/toggle-easyadserver`, {
        easyadserver_access: false,
      });
      toast.success(res.data?.message || 'EasyAdServer access disabled!');
      refetchUsers();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to update EasyAdServer access'));
    } finally {
      setTogglingUserId(null);
    }
  };

  const handleUpdateActiveStatus = async (
    targetUser: AdminUserRecord,
    activate: boolean
  ) => {
    const targetId = getUserId(targetUser);
    if (!targetId) return;

    setUpdatingStatusUserId(targetId);
    try {
      await api.patch(`/admin/users/${targetId}/status`, {
        account_status: activate ? 'Enabled' : 'Suspended',
      });
      toast.success(
        activate
          ? `${targetUser.email} has been enabled.`
          : `${targetUser.email} has been suspended.`
      );
      setDeactivateTarget(null);
      refetchUsers();
      refetchStats();
      rqClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(
          err,
          activate ? 'Failed to enable user.' : 'Failed to suspend user.'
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
    trialFilter !== 'ALL' ||
    presenceFilter !== 'ALL';

  const renderRowActionMenu = (
    u: AdminUserRecord,
    userId: string,
    menuScope: 'table' | 'grid' | 'mobile',
    isCurrentAdmin: boolean,
    roleKey: string,
    isUserActive: boolean
  ) => {
    const menuKey = `${menuScope}:${userId}`;
    const isOpen = openRowMenuId === menuKey;
    const isProtectedOwner = roleKey === 'OWNER' && !isPlatformScope && callerRole !== 'OWNER';
    const isProtected = isCurrentAdmin || roleKey === 'SUPER_ADMIN' || roleKey === 'OWNER' || roleKey === 'ADMIN';
    const isImpersonating = isImpersonatingId === userId;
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
                setSelectedUserIdForView(userId);
              }}
              className="w-full text-left px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <span>View Profile</span>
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

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpenRowMenuId(null);
                handleOpenEasyAdServerConfig(u);
              }}
              className="w-full text-left px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
            >
              <Key className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              <span>EasyAdServer Token</span>
            </button>

            {!isProtected && (
              <button
                type="button"
                role="menuitem"
                disabled={isImpersonating || !isUserActive}
                onClick={() => {
                  setOpenRowMenuId(null);
                  handleImpersonate(u);
                }}
                className="w-full text-left px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-50 rounded-lg flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <LogIn className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                <span>{isImpersonating ? 'Switching...' : 'Login as User'}</span>
              </button>
            )}

            {!isProtected && (
              <>
                <hr className="my-1 border-slate-100" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenRowMenuId(null);
                    setCreditTargetUser(u);
                  }}
                  className="w-full text-left px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-lg flex items-center gap-2 cursor-pointer"
                >
                  <Coins className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                  <span>Manage Credits &amp; Access</span>
                </button>
                {u.trial_status === 'trial_expired' || u.trial_status === 'locked' ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenRowMenuId(null);
                      setTrialActionTarget({ user: u, mode: 'unlock' });
                    }}
                    className="w-full text-left px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 rounded-lg flex items-center gap-2 cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                    <span>Unlock Account</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenRowMenuId(null);
                      setTrialActionTarget({ user: u, mode: 'lock' });
                    }}
                    className="w-full text-left px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded-lg flex items-center gap-2 cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5 text-rose-600" aria-hidden="true" />
                    <span>Lock Account</span>
                  </button>
                )}
              </>
            )}

            {!isProtected && (
              <>
                <hr className="my-1 border-slate-100" />
                {isUserActive ? (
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
                      handleUpdateActiveStatus(u, true);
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
      {/* TOP HEADER (Exact 1:1 Match with Leads Page & Mail Sender) */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
            <Users className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg lg:text-xl font-bold text-slate-900 tracking-tight">
                User Management
              </h1>
              <span className="inline-flex items-center gap-1.5 bg-slate-50/80 border border-slate-200/80 rounded-full px-3 py-1 text-xs font-semibold text-slate-700">
                <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                {(statsData?.total_users ?? totalUsers).toLocaleString()} Users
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
              Manage workspace users, role assignments, permissions, and account status ({getTimezoneShortCode(workspaceTimezone)}).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-end">
          <div className="inline-flex items-center gap-1.5 bg-slate-50/80 border border-slate-200/80 rounded-full px-3 py-1.5 text-xs">
            <Globe className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            <label htmlFor="users-workspace-timezone" className="sr-only">
              Workspace Timezone
            </label>
            <select
              id="users-workspace-timezone"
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
            onClick={() => setIsTrialSettingsOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-slate-50/80 text-slate-700 hover:text-slate-900 border border-slate-200/80 hover:bg-slate-100 transition-all cursor-pointer"
            title="Configure 7-day free trial and company WhatsApp number"
          >
            <Sliders className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
            <span>Trial &amp; WhatsApp</span>
          </button>

          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-slate-50/80 text-slate-700 hover:text-slate-900 border border-slate-200/80 hover:bg-slate-100 transition-all cursor-pointer"
            title="Refresh user directory"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-slate-500 ${isRefetching ? 'animate-spin text-blue-600' : ''}`}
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

      {/* SUMMARY KPI CARDS (Exact 1:1 Match with Leads Page) */}
      <section aria-label="User summary" className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => {
            setStatusFilter('ALL');
            setRoleFilter('ALL');
            setPage(1);
          }}
          title="Show all registered platform users"
          className={`text-left rounded-xl border px-3.5 py-2.5 transition-all cursor-pointer shadow-2xs hover:shadow-xs ${
            statusFilter === 'ALL' && roleFilter === 'ALL'
              ? 'ring-2 ring-blue-500/25 border-blue-400 bg-blue-50/30'
              : 'border-slate-200 bg-white text-slate-900 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500 truncate">
              Total Registered
            </span>
            <span className="w-2 h-2 rounded-full shrink-0 bg-blue-600" />
          </div>
          <div className="mt-1 text-lg font-bold tracking-tight text-slate-900 tabular-nums">
            {loadingStats && statsData === undefined
              ? '—'
              : Number(statsData?.total_users ?? totalUsers).toLocaleString()}
          </div>
        </button>

        <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500 truncate">
              Active Sessions
            </span>
            <span className="w-2 h-2 rounded-full shrink-0 bg-emerald-500" />
          </div>
          <div className="mt-1 text-lg font-bold tracking-tight text-emerald-800 tabular-nums">
            {loadingStats
              ? '—'
              : Number(statsData?.logged_in_users ?? totalUsers).toLocaleString()}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500 truncate">
              Active Today
            </span>
            <span className="w-2 h-2 rounded-full shrink-0 bg-sky-500" />
          </div>
          <div className="mt-1 text-lg font-bold tracking-tight text-sky-800 tabular-nums">
            {loadingStats
              ? '—'
              : Number(statsData?.active_users_today ?? 0).toLocaleString()}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500 truncate">
              New Today
            </span>
            <span className="w-2 h-2 rounded-full shrink-0 bg-indigo-500" />
          </div>
          <div className="mt-1 text-lg font-bold tracking-tight text-indigo-800 tabular-nums">
            {loadingStats
              ? '—'
              : Number(statsData?.today_new_users ?? 0).toLocaleString()}
          </div>
        </div>
      </section>

      {/* SEARCH & FILTER BAR (Exact 1:1 Match with LeadsFilterBar) */}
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

      {/* TRIAL & ACCESS STATUS FILTER PILLS */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1">
          Trial / Access:
        </span>
        {[
          { key: 'ALL', label: 'All' },
          { key: 'trial_active', label: 'Trial Active', count: usersData?.trial_counts?.trial_active },
          { key: 'trial_expired', label: 'Trial Expired', count: usersData?.trial_counts?.trial_expired },
          { key: 'active', label: 'Active (Unlocked)', count: usersData?.trial_counts?.active },
          { key: 'locked', label: 'Locked', count: usersData?.trial_counts?.locked },
        ].map((tab) => {
          const isSelected = trialFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                setTrialFilter(tab.key);
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                isSelected
                  ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                    isSelected ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* MAIN CONTENT: LOADING SKELETON / ERROR / EMPTY / TABLE / GRID / MOBILE CARDS */}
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
                    <div className="h-5 bg-slate-200/70 rounded-full w-16" />
                    <div className="space-y-1.5">
                      <div className="h-3 bg-slate-200/70 rounded w-24" />
                      <div className="h-2.5 bg-slate-100 rounded w-20" />
                    </div>
                    <div className="h-5 bg-slate-200/70 rounded w-24" />
                    <div className="h-7 bg-slate-200/70 rounded-lg w-20 ml-auto" />
                  </div>
                ))}
              </div>
            </div>
            <div className="md:hidden p-4 space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-32 rounded-xl border border-slate-200 bg-slate-50/60 animate-pulse"
                />
              ))}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 animate-pulse">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="h-52 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
              />
            ))}
          </div>
        )
      ) : isUsersError ? (
        <div className="flex flex-col items-center justify-center py-20 bg-white rounded-2xl border border-rose-200 shadow-2xs text-center px-4">
          <AlertCircle className="w-11 h-11 text-rose-400 mb-3" aria-hidden="true" />
          <h3 className="text-base font-bold text-slate-800">Unable to load users</h3>
          <p className="text-sm text-slate-500 mt-1 max-w-sm">
            Something went wrong while fetching the user directory. Please try again.
          </p>
          <button
            type="button"
            onClick={() => setIsTrialSettingsOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-slate-50/80 text-slate-700 hover:text-slate-900 border border-slate-200/80 hover:bg-slate-100 transition-all cursor-pointer"
            title="Configure 7-day free trial and company WhatsApp number"
          >
            <Sliders className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
            <span>Trial &amp; WhatsApp</span>
          </button>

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
              : 'Click "+ Add User" to invite or create your first platform account.'}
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
          {/* DESKTOP TABLE VIEW (viewMode === 'list') */}
          {viewMode === 'list' ? (
            <div className="hidden md:block bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-visible">
              <div
                tabIndex={0}
                role="region"
                aria-label="User management table"
                className="w-full focus:outline-none"
              >
                <table className="w-full text-left border-separate border-spacing-0">
                  <caption className="sr-only">
                    Registered platform users, roles, status, module permissions, and actions
                  </caption>
                  <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <tr>
                      <th scope="col" className="px-4 py-3 w-[24%] border-b border-slate-200 rounded-tl-2xl">
                        User
                      </th>
                      <th scope="col" className="px-3 py-3 w-[10%] border-b border-slate-200">
                        Role
                      </th>
                      <th scope="col" className="px-3 py-3 w-[11%] border-b border-slate-200">
                        Status
                      </th>
                      <th scope="col" className="px-3 py-3 w-[16%] border-b border-slate-200">
                        Company &amp; Location
                      </th>
                      <th scope="col" className="px-3 py-3 w-[18%] border-b border-slate-200">
                        Module Access
                      </th>
                      <th scope="col" className="px-3 py-3 w-[11%] border-b border-slate-200">
                        Activity
                      </th>
                      <th scope="col" className="px-4 py-3 w-[10%] text-right border-b border-slate-200 rounded-tr-2xl">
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
                      const isUserActive = statusVal === 'Enabled';
                      const isDetailOpen = selectedUserIdForView === userId;

                      return (
                        <tr
                          key={userId}
                          onClick={() => setSelectedUserIdForView(userId)}
                          className={`group transition-colors cursor-pointer ${
                            isDetailOpen ? 'bg-blue-50/60' : 'hover:bg-slate-50/80'
                          }`}
                        >
                          {/* 1. User */}
                          <td className="px-4 py-3.5 align-top">
                            <div className="flex items-start gap-2.5">
                              <div
                                className={`w-9 h-9 rounded-lg flex items-center justify-center font-bold text-xs border ${palette} shrink-0 mt-0.5`}
                              >
                                {initial}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-semibold text-slate-900 text-sm leading-snug group-hover:text-blue-700 transition-colors truncate">
                                    {u.full_name || 'Unnamed User'}
                                  </span>
                                  {isCurrentAdmin && (
                                    <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                      You
                                    </span>
                                  )}
                                </div>
                                <span className="text-xs text-slate-500 block truncate mt-0.5">
                                  {u.email}
                                </span>
                              </div>
                            </div>
                          </td>

                          {/* 2. Role */}
                          <td className="px-3 py-3.5 align-top">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${roleMeta.badgeClass}`}
                            >
                              {roleMeta.label}
                            </span>
                          </td>

                          {/* 3. Account & Live Presence Status */}
                          <td className="px-3 py-3.5 align-top space-y-1">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${statusMeta.badgeClass}`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusMeta.dotClass}`}
                              />
                              <span>{statusMeta.label}</span>
                            </span>
                            <div>
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.2 rounded-full text-[10px] font-semibold border ${presenceMeta.badgeClass}`}
                                title={`Last active: ${presenceMeta.relativeLabel}`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${presenceMeta.dotClass}`}
                                />
                                <span>{presenceMeta.label}</span>
                              </span>
                              {(() => {
                                const tMeta = getTrialStatusMeta(u.trial_status);
                                return (
                                  <>
                                    <span
                                      className={`inline-flex items-center gap-1 px-2 py-0.2 rounded-full text-[10px] font-semibold border ${tMeta.badgeClass}`}
                                      title={
                                        u.trial_end_at
                                          ? `Trial ends: ${formatUserDateTime(u.trial_end_at, '—', workspaceTimezone)}`
                                          : undefined
                                      }
                                    >
                                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tMeta.dotClass}`} />
                                      <span>{tMeta.label}</span>
                                    </span>
                                    {u.trial_status === 'trial_active' && (
                                      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-blue-600 tabular-nums">
                                        <Clock className="w-2.5 h-2.5" />
                                        {formatTrialRemaining(u.trial_remaining_seconds)}
                                      </span>
                                    )}
                                    {u.is_unlimited_credits || u.access_mode === 'full_access' ? (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 w-fit">
                                        <InfinityIcon className="w-2.5 h-2.5" />
                                        Unlimited Credits
                                      </span>
                                    ) : (
                                      <span
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border w-fit tabular-nums ${
                                          (u.available_credits ?? 0) <= 0
                                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                                            : (u.available_credits ?? 0) <= 50
                                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                                              : 'bg-slate-50 text-slate-700 border-slate-200'
                                        }`}
                                      >
                                        <Coins className="w-2.5 h-2.5" />
                                        {u.available_credits ?? 500} / {u.total_allocated_credits ?? 500} cr
                                      </span>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                          </td>

                          {/* 4. Company & Location */}
                          <td className="px-3 py-3.5 align-top">
                            <div className="text-xs font-medium text-slate-800 truncate max-w-[170px]">
                              {u.company_name || '—'}
                            </div>
                            <div className="flex items-center gap-1 text-[11px] text-slate-500 mt-0.5 truncate max-w-[170px]">
                              <MapPin className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                              <span className="truncate">
                                {[u.state, u.country].filter(Boolean).join(', ') || 'Not specified'}
                              </span>
                            </div>
                          </td>

                          {/* 5. Module Access (Preserves 1-click toggles cleanly) */}
                          <td
                            className="px-3 py-3.5 align-top"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="space-y-1.5 text-xs">
                              {/* Auto LeadFinder Toggle */}
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 truncate">
                                  <Compass
                                    className={`w-3 h-3 shrink-0 ${
                                      u.auto_leadfinder_access ? 'text-teal-600' : 'text-slate-400'
                                    }`}
                                    aria-hidden="true"
                                  />
                                  <span className="truncate">
                                    {u.auto_leadfinder_access
                                      ? u.email?.toLowerCase() === 'kutchtourguide@gmail.com'
                                        ? 'Auto: Travel'
                                        : u.auto_leadfinder_keyword || 'Auto LeadFinder'
                                      : 'Auto LeadFinder'}
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={Boolean(u.auto_leadfinder_access)}
                                  aria-label={`Toggle Auto LeadFinder for ${u.email}`}
                                  disabled={togglingUserId === userId}
                                  onClick={() => handleToggleAutoLeadFinder(userId)}
                                  className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/30 disabled:opacity-50 ${
                                    u.auto_leadfinder_access ? 'bg-teal-600' : 'bg-slate-200'
                                  }`}
                                >
                                  <span
                                    className={`pointer-events-none inline-block h-3 w-3 transform rounded-full bg-white shadow-2xs transition duration-200 ${
                                      u.auto_leadfinder_access ? 'translate-x-3' : 'translate-x-0'
                                    }`}
                                  />
                                </button>
                              </div>

                              {/* EasyAdServer Toggle + Key */}
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 truncate">
                                  <Send
                                    className={`w-3 h-3 shrink-0 ${
                                      u.easyadserver_access ? 'text-emerald-600' : 'text-slate-400'
                                    }`}
                                    aria-hidden="true"
                                  />
                                  <span>EasyAdServer</span>
                                </span>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenEasyAdServerConfig(u)}
                                    title={
                                      u.easyadserver_token
                                        ? 'Edit EasyAdServer Token (Configured)'
                                        : 'Set EasyAdServer Token'
                                    }
                                    aria-label={`Configure EasyAdServer token for ${u.email}`}
                                    className={`p-0.5 rounded transition-colors cursor-pointer ${
                                      u.easyadserver_token
                                        ? 'text-emerald-600 hover:bg-emerald-50'
                                        : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                                    }`}
                                  >
                                    <Key className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={Boolean(u.easyadserver_access)}
                                    aria-label={`Toggle EasyAdServer for ${u.email}`}
                                    disabled={togglingUserId === userId}
                                    onClick={() => handleToggleEasyAdServer(userId, u)}
                                    className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/30 disabled:opacity-50 ${
                                      u.easyadserver_access ? 'bg-emerald-600' : 'bg-slate-200'
                                    }`}
                                  >
                                    <span
                                      className={`pointer-events-none inline-block h-3 w-3 transform rounded-full bg-white shadow-2xs transition duration-200 ${
                                        u.easyadserver_access ? 'translate-x-3' : 'translate-x-0'
                                      }`}
                                    />
                                  </button>
                                </div>
                              </div>

                              {/* Optional subtle Email/WhatsApp badges */}
                              {(u.email_automation_access || u.whatsapp_automation_access) && (
                                <div className="flex items-center gap-1 pt-0.5 flex-wrap">
                                  {u.email_automation_access && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-medium bg-orange-50 text-orange-700 border border-orange-200/80">
                                      <Mail className="w-2.5 h-2.5" aria-hidden="true" />
                                      Mail
                                    </span>
                                  )}
                                  {u.whatsapp_automation_access && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200/80">
                                      <MessageSquare className="w-2.5 h-2.5" aria-hidden="true" />
                                      WhatsApp
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* 6. Activity (Last Login & Registered) */}
                          <td className="px-3 py-3.5 align-top text-xs whitespace-nowrap">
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

                          {/* 7. Actions (Matches Leads Page) */}
                          <td
                            className="px-4 py-3.5 align-top text-right relative"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center justify-end gap-1">
                              {u.trial_status === 'trial_expired' || u.trial_status === 'locked' ? (
                                <button
                                  type="button"
                                  onClick={() => setTrialActionTarget({ user: u, mode: 'unlock' })}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-700 transition-colors cursor-pointer whitespace-nowrap"
                                  title="Unlock user account"
                                >
                                  <Unlock className="w-3 h-3" aria-hidden="true" />
                                  <span>Unlock</span>
                                </button>
                              ) : (
                                !isCurrentAdmin &&
                                roleKey !== 'SUPER_ADMIN' &&
                                roleKey !== 'OWNER' &&
                                roleKey !== 'ADMIN' && (
                                  <button
                                    type="button"
                                    onClick={() => setTrialActionTarget({ user: u, mode: 'lock' })}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-xs font-semibold text-rose-700 transition-colors cursor-pointer whitespace-nowrap"
                                    title="Lock user account"
                                  >
                                    <Lock className="w-3 h-3" aria-hidden="true" />
                                    <span>Lock</span>
                                  </button>
                                )
                              )}
                              <button
                                type="button"
                                onClick={() => setCreditTargetUser(u)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50/70 hover:bg-blue-100 text-xs font-semibold text-blue-700 transition-colors cursor-pointer whitespace-nowrap"
                                title="Manage user credits and Full Access"
                              >
                                <Coins className="w-3 h-3" aria-hidden="true" />
                                <span>Credits</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setSelectedUserIdForView(userId)}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                View
                              </button>
                              {renderRowActionMenu(
                                u,
                                userId,
                                'table',
                                isCurrentAdmin,
                                roleKey,
                                isUserActive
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
            /* DESKTOP GRID VIEW (Matches Leads Page Grid Cards) */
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
                const isUserActive = statusVal === 'Enabled';

                return (
                  <div
                    key={userId}
                    onClick={() => setSelectedUserIdForView(userId)}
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
                          {(() => {
                            const tMeta = getTrialStatusMeta(u.trial_status);
                            return (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${tMeta.badgeClass}`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${tMeta.dotClass}`} />
                                {tMeta.label}
                                {u.trial_status === 'trial_active'
                                  ? ` · ${formatTrialRemaining(u.trial_remaining_seconds)}`
                                  : ''}
                              </span>
                            );
                          })()}
                          {isCurrentAdmin && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                              You
                            </span>
                          )}
                        </div>
                        {renderRowActionMenu(u, userId, 'grid', isCurrentAdmin, roleKey, isUserActive)}
                      </div>

                      <div className="flex items-center gap-3">
                        <div
                          className={`w-11 h-11 rounded-xl flex items-center justify-center font-bold text-sm border ${palette} shrink-0`}
                        >
                          {initial}
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-bold text-slate-900 truncate text-base">
                            {u.full_name || 'Unnamed User'}
                          </h3>
                          <p className="text-xs text-slate-500 truncate">{u.email}</p>
                        </div>
                      </div>

                      <div className="text-xs text-slate-600 space-y-1">
                        <div className="flex items-center gap-1.5 truncate">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                          <span className="truncate">
                            {[u.company_name, u.state, u.country].filter(Boolean).join(' · ') ||
                              'No company or location'}
                          </span>
                        </div>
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
                      <div className="flex items-center gap-1.5">
                        {u.trial_status === 'trial_expired' || u.trial_status === 'locked' ? (
                          <button
                            type="button"
                            onClick={() => setTrialActionTarget({ user: u, mode: 'unlock' })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-700 cursor-pointer"
                          >
                            <Unlock className="w-3 h-3" />
                            Unlock
                          </button>
                        ) : (
                          !isCurrentAdmin &&
                          roleKey !== 'SUPER_ADMIN' &&
                          roleKey !== 'OWNER' &&
                          roleKey !== 'ADMIN' && (
                            <button
                              type="button"
                              onClick={() => setTrialActionTarget({ user: u, mode: 'lock' })}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-700 cursor-pointer"
                            >
                              <Lock className="w-3 h-3" />
                              Lock
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedUserForEdit(u)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedUserIdForView(userId)}
                          className="px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold cursor-pointer"
                        >
                          View
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* MOBILE CARD LIST VIEW (Exact 1:1 Match with Leads Page) */}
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
              const isUserActive =
                statusVal.toLowerCase() === 'active' && u.is_active !== false;

              return (
                <div
                  key={userId}
                  onClick={() => setSelectedUserIdForView(userId)}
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
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${statusMeta.badgeClass}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                        {statusMeta.label}
                      </span>
                      {renderRowActionMenu(u, userId, 'mobile', isCurrentAdmin, roleKey, isUserActive)}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${roleMeta.badgeClass}`}
                    >
                      {roleMeta.label}
                    </span>
                    {(() => {
                      const tMeta = getTrialStatusMeta(u.trial_status);
                      return (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${tMeta.badgeClass}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${tMeta.dotClass}`} />
                          {tMeta.label}
                          {u.trial_status === 'trial_active'
                            ? ` · ${formatTrialRemaining(u.trial_remaining_seconds)}`
                            : ''}
                        </span>
                      );
                    })()}
                    <span className="text-slate-400">·</span>
                    <span className="truncate">
                      {u.company_name || 'No company'}
                    </span>
                    {(u.state || u.country) && (
                      <>
                        <span className="text-slate-400">·</span>
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          <MapPin className="w-3 h-3 text-slate-400" aria-hidden="true" />
                          {[u.state, u.country].filter(Boolean).join(', ')}
                        </span>
                      </>
                    )}
                  </div>

                  {/* Mobile 1-Click Module Toggles */}
                  <div
                    className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-xs"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      disabled={togglingUserId === userId}
                      onClick={() => handleToggleAutoLeadFinder(userId)}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        u.auto_leadfinder_access
                          ? 'bg-teal-50 border-teal-200 text-teal-800'
                          : 'bg-slate-50 border-slate-200 text-slate-500'
                      }`}
                    >
                      <Compass className="w-3 h-3" aria-hidden="true" />
                      <span>Auto: {u.auto_leadfinder_access ? 'On' : 'Off'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={togglingUserId === userId}
                      onClick={() => handleToggleEasyAdServer(userId, u)}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        u.easyadserver_access
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-slate-50 border-slate-200 text-slate-500'
                      }`}
                    >
                      <Send className="w-3 h-3" aria-hidden="true" />
                      <span>EAS: {u.easyadserver_access ? 'On' : 'Off'}</span>
                    </button>
                  </div>

                  <div
                    className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="text-slate-500 truncate">
                      Last login: {formatUserDateTime(u.last_login, 'Never', workspaceTimezone)}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {u.trial_status === 'trial_expired' || u.trial_status === 'locked' ? (
                        <button
                          type="button"
                          onClick={() => setTrialActionTarget({ user: u, mode: 'unlock' })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold cursor-pointer"
                        >
                          <Unlock className="w-3 h-3" /> Unlock
                        </button>
                      ) : (
                        !isCurrentAdmin &&
                        roleKey !== 'SUPER_ADMIN' &&
                        roleKey !== 'OWNER' &&
                        roleKey !== 'ADMIN' && (
                          <button
                            type="button"
                            onClick={() => setTrialActionTarget({ user: u, mode: 'lock' })}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-semibold cursor-pointer"
                          >
                            <Lock className="w-3 h-3" /> Lock
                          </button>
                        )
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedUserIdForView(userId)}
                        className="px-3 py-1 rounded-lg bg-blue-50 text-blue-700 font-semibold cursor-pointer"
                      >
                        View Details
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* PAGINATION BAR (Exact 1:1 Match with Leads Page) */}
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
            <span className="font-bold text-slate-800">
              {totalUsers.toLocaleString()}
            </span>{' '}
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

      <DeactivateUserDialog
        user={deactivateTarget}
        isLoading={Boolean(updatingStatusUserId)}
        onClose={() => setDeactivateTarget(null)}
        onConfirm={(target) => handleUpdateActiveStatus(target, false)}
      />

      <TrialActionModal
        user={trialActionTarget?.user || null}
        mode={trialActionTarget?.mode || null}
        isSubmitting={isSubmittingTrialAction}
        onClose={() => setTrialActionTarget(null)}
        onConfirm={handleTrialActionConfirm}
      />

      <TrialSettingsModal
        isOpen={isTrialSettingsOpen}
        onClose={() => setIsTrialSettingsOpen(false)}
      />

      <CreditManagementModal
        user={creditTargetUser}
        onClose={() => setCreditTargetUser(null)}
        onUpdated={() => {
          refetchUsers();
          queryClient.invalidateQueries({ queryKey: ['userProfile'] });
        }}
      />

      {/* Modals & Drawers */}
      <CreateUserModal
        isOpen={isCreateOpen}
        isPlatformScope={isPlatformScope}
        callerRole={callerRole}
        onClose={() => setIsCreateOpen(false)}
        onSuccess={() => {
          refetchUsers();
          refetchStats();
          rqClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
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
          rqClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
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
          rqClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
        }}
      />

      <UserDetailsModal
        userId={selectedUserIdForView}
        isOpen={!!selectedUserIdForView}
        workspaceTimezone={workspaceTimezone}
        onClose={() => setSelectedUserIdForView(null)}
        onImpersonate={(u) => handleImpersonate(u)}
        onEdit={(u) => setSelectedUserForEdit(u)}
        onConfigureEasyAdServer={(u) => handleOpenEasyAdServerConfig(u)}
      />

      <DeleteUserDialog
        user={selectedUserForDelete}
        isOpen={!!selectedUserForDelete}
        onClose={() => setSelectedUserForDelete(null)}
        onSuccess={() => {
          refetchUsers();
          refetchStats();
        }}
      />

      <EasyAdServerConfigModal
        user={easyAdServerUser}
        isOpen={isEasyAdServerModalOpen}
        onClose={() => setIsEasyAdServerModalOpen(false)}
        onSuccess={() => {
          refetchUsers();
          refetchStats();
        }}
      />
    </div>
  );
}
