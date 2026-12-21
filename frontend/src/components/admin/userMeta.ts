import {
  formatRelativeActivity,
  formatWorkspaceDate,
  formatWorkspaceDateTime,
  formatWorkspaceDateTooltip,
} from '@/src/lib/dateUtils';

export interface AdminUserRecord {
  _id?: string;
  id?: string;
  email: string;
  full_name?: string;
  mobile_number?: string;
  company_name?: string;
  country?: string;
  state?: string;
  role?: string;
  tenant_id?: string | null;
  workspace_id?: string | null;
  is_platform_admin?: boolean;
  account_status?: string;
  is_active?: boolean;
  is_superuser?: boolean;
  presence_status?: 'Online' | 'Recently Active' | 'Offline' | string;
  presence_label?: string;
  activity_window?: string;
  last_active_at?: string | null;
  timezone?: string | null;
  easyadserver_access?: boolean;
  easyadserver_token?: string;
  email_automation_access?: boolean;
  whatsapp_automation_access?: boolean;
  cron_leadfinder_access?: boolean;
  email_provider?: {
    provider_name?: string;
    logo_key?: string;
    detection_status?: string;
    detection_method?: string;
  };
  created_at?: string | null;
  last_login?: string | null;
  trial_status?: 'trial_active' | 'trial_expired' | 'active' | 'locked' | string;
  trial_start_at?: string | null;
  trial_end_at?: string | null;
  is_trial_used?: boolean;
  trial_remaining_seconds?: number;
  is_account_locked?: boolean;
  unlocked_at?: string | null;
  unlocked_by?: string | null;
  locked_at?: string | null;
  locked_by?: string | null;
  lock_reason?: string | null;
  available_credits?: number;
  total_allocated_credits?: number;
  total_credits_consumed?: number;
  access_mode?: 'credits' | 'full_access' | string;
  is_unlimited_credits?: boolean;
  ai_x_api?: {
    has_key: boolean;
    status: 'active' | 'revoked' | 'not_configured' | string;
    key_prefix?: string | null;
    key_last4?: string | null;
    masked_key?: string | null;
    created_at?: string | null;
    last_used_at?: string | null;
    revoked_at?: string | null;
    total_leads_exported?: number;
    total_requests?: number;
  };
}

export const AVATAR_PALETTES = [
  'bg-rose-50 text-rose-600 border-rose-100',
  'bg-blue-50 text-blue-600 border-blue-100',
  'bg-emerald-50 text-emerald-600 border-emerald-100',
  'bg-purple-50 text-purple-600 border-purple-100',
  'bg-amber-50 text-amber-600 border-amber-100',
  'bg-teal-50 text-teal-600 border-teal-100',
] as const;

export const MODAL_INPUT_CLASS =
  'w-full rounded-xl border border-slate-200/80 bg-slate-50/60 focus:bg-white py-2.5 px-3 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15 disabled:opacity-60 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed';

export const MODAL_LABEL_CLASS =
  'block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5';

export const SECONDARY_PILL_BUTTON_CLASS =
  'px-4 py-2 rounded-full text-xs font-semibold bg-slate-50/80 text-slate-700 hover:text-slate-900 border border-slate-200/80 hover:bg-slate-100 transition-all cursor-pointer disabled:opacity-50';

export const PRIMARY_PILL_BUTTON_CLASS =
  'inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-all cursor-pointer active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed';

export const ROLE_META: Record<string, { label: string; badgeClass: string }> = {
  SUPER_ADMIN: {
    label: 'Super Admin',
    badgeClass: 'bg-purple-50 text-purple-700 border-purple-200',
  },
  OWNER: {
    label: 'Owner',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  ADMIN: {
    label: 'Admin',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
  },
  MANAGER: {
    label: 'Manager',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  MEMBER: {
    label: 'Member',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  USER: {
    label: 'Member',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  VIEWER: {
    label: 'Viewer',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
};

export const STATUS_META: Record<
  string,
  { label: string; badgeClass: string; dotClass: string }
> = {
  enabled: {
    label: 'Enabled',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  invited: {
    label: 'Invited / Pending',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    dotClass: 'bg-amber-500',
  },
  suspended: {
    label: 'Suspended',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    dotClass: 'bg-rose-500',
  },
};

export const TRIAL_STATUS_META: Record<
  string,
  { label: string; badgeClass: string; dotClass: string }
> = {
  trial_active: {
    label: 'Trial Active',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
    dotClass: 'bg-blue-500',
  },
  trial_expired: {
    label: 'Trial Expired',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    dotClass: 'bg-rose-500',
  },
  active: {
    label: 'Active (Unlocked)',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  locked: {
    label: 'Locked',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    dotClass: 'bg-amber-500',
  },
};

export function getTrialStatusMeta(trialStatus?: string | null) {
  const key = String(trialStatus || 'active').trim().toLowerCase();
  return TRIAL_STATUS_META[key] || TRIAL_STATUS_META.active;
}

export function formatTrialRemaining(seconds?: number | null): string {
  if (!seconds || seconds <= 0) return '0m left';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  if (days >= 1) return `${days}d ${hours}h left`;
  const mins = Math.floor((seconds % 3600) / 60);
  if (hours >= 1) return `${hours}h ${mins}m left`;
  return `${mins}m left`;
}

export const PRESENCE_META: Record<
  string,
  { label: string; badgeClass: string; dotClass: string }
> = {
  online: {
    label: 'Online',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-500 animate-pulse',
  },
  'recently active': {
    label: 'Recently Active',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
    dotClass: 'bg-sky-500',
  },
  offline: {
    label: 'Offline',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
    dotClass: 'bg-slate-400',
  },
};

export function isWorkspaceAdminRole(role?: string | null, isSuperuser?: boolean, isPlatformAdmin?: boolean): boolean {
  if (isPlatformAdmin || isSuperuser) return true;
  const upper = String(role || '').trim().toUpperCase();
  return upper === 'SUPER_ADMIN' || upper === 'OWNER' || upper === 'ADMIN';
}

export function getUserId(user: AdminUserRecord | null | undefined): string {
  return String(user?._id || user?.id || '');
}

export function getUserRoleKey(user: AdminUserRecord | null | undefined): string {
  return String(user?.role || 'USER').toUpperCase();
}

export function getUserRoleMeta(role?: string): { label: string; badgeClass: string } {
  const key = String(role || 'USER').toUpperCase();
  return (
    ROLE_META[key] || {
      label: key.charAt(0) + key.slice(1).toLowerCase(),
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    }
  );
}

/** Normalize canonical & legacy administrative status values to Enabled | Invited | Suspended. */
export function getUserStatusValue(user: AdminUserRecord | null | undefined): 'Enabled' | 'Invited' | 'Suspended' {
  const raw = String(user?.account_status || '').trim().toLowerCase();
  if (raw === 'suspended' || raw === 'inactive' || raw === 'deactivated' || raw === 'disabled' || raw === 'blocked') {
    return 'Suspended';
  }
  if (raw === 'invited' || raw === 'pending' || raw === 'invited / pending' || raw === 'invited/pending') {
    return 'Invited';
  }
  if (raw === 'enabled' || raw === 'active') {
    return user?.is_active === false ? 'Suspended' : 'Enabled';
  }
  return user?.is_active === false ? 'Suspended' : 'Enabled';
}

export function getUserStatusMeta(status?: string): {
  label: string;
  badgeClass: string;
  dotClass: string;
} {
  const normalized = String(status || 'Enabled').trim().toLowerCase();
  if (normalized === 'suspended' || normalized === 'inactive' || normalized === 'deactivated' || normalized === 'disabled') {
    return STATUS_META.suspended;
  }
  if (normalized === 'invited' || normalized === 'pending' || normalized === 'invited / pending' || normalized === 'invited/pending') {
    return STATUS_META.invited;
  }
  return STATUS_META.enabled;
}

export function getUserPresenceMeta(user: AdminUserRecord | null | undefined): {
  key: 'online' | 'recently active' | 'offline';
  label: string;
  badgeClass: string;
  dotClass: string;
  relativeLabel: string;
} {
  const accountStatus = getUserStatusValue(user);
  const activityTimestamp = user?.last_active_at || user?.last_login;
  const relativeLabel = activityTimestamp ? formatRelativeActivity(activityTimestamp) : 'Never';

  if (accountStatus !== 'Enabled') {
    return {
      key: 'offline',
      ...PRESENCE_META.offline,
      relativeLabel,
    };
  }

  const backendPresence = String(user?.presence_status || '').trim().toLowerCase();
  if (backendPresence === 'online') {
    return { key: 'online', ...PRESENCE_META.online, relativeLabel };
  }
  if (backendPresence === 'recently active') {
    return { key: 'recently active', ...PRESENCE_META['recently active'], relativeLabel };
  }
  if (backendPresence === 'offline') {
    return { key: 'offline', ...PRESENCE_META.offline, relativeLabel };
  }

  // Fallback client calculation when viewing an older user payload
  if (activityTimestamp) {
    const parsed = new Date(activityTimestamp);
    if (!Number.isNaN(parsed.getTime())) {
      const diffMs = Date.now() - parsed.getTime();
      if (diffMs <= 15 * 60 * 1000 && diffMs >= -5 * 60 * 1000) {
        return { key: 'online', ...PRESENCE_META.online, relativeLabel };
      }
      if (diffMs <= 7 * 24 * 60 * 60 * 1000 && diffMs >= -5 * 60 * 1000) {
        return { key: 'recently active', ...PRESENCE_META['recently active'], relativeLabel };
      }
    }
  }

  return { key: 'offline', ...PRESENCE_META.offline, relativeLabel };
}

export function getUserInitials(user: AdminUserRecord | null | undefined): string {
  const name = (user?.full_name || '').trim();
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean);
    const initials = parts.map((p) => p[0]).join('').slice(0, 2).toUpperCase();
    if (initials) return initials;
  }
  return (user?.email?.[0] || 'U').toUpperCase();
}

export function formatUserDate(
  value?: string | null,
  fallback = '—',
  timeZone?: string | null
): string {
  return formatWorkspaceDate(value, timeZone, fallback);
}

export function formatUserDateTime(
  value?: string | null,
  fallback = 'Never',
  timeZone?: string | null,
  includeZone = true
): string {
  return formatWorkspaceDateTime(value, timeZone, fallback, includeZone);
}

export function formatUserDateTooltip(
  value?: string | null,
  timeZone?: string | null
): string | undefined {
  return formatWorkspaceDateTooltip(value, timeZone);
}

export function getPaginationPages(
  currentPageZeroBased: number,
  totalPages: number
): (number | 'ellipsis-start' | 'ellipsis-end')[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i);
  }
  if (currentPageZeroBased < 4) {
    return [0, 1, 2, 3, 4, 'ellipsis-end', totalPages - 1];
  }
  if (currentPageZeroBased >= totalPages - 4) {
    return [
      0,
      'ellipsis-start',
      totalPages - 5,
      totalPages - 4,
      totalPages - 3,
      totalPages - 2,
      totalPages - 1,
    ];
  }
  return [
    0,
    'ellipsis-start',
    currentPageZeroBased - 1,
    currentPageZeroBased,
    currentPageZeroBased + 1,
    'ellipsis-end',
    totalPages - 1,
  ];
}
