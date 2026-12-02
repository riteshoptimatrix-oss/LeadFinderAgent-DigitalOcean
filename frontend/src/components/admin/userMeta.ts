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
  account_status?: string;
  is_active?: boolean;
  is_superuser?: boolean;
  auto_leadfinder_access?: boolean;
  auto_leadfinder_keyword?: string;
  auto_leadfinder_visibility?: string;
  easyadserver_access?: boolean;
  easyadserver_token?: string;
  email_automation_access?: boolean;
  whatsapp_automation_access?: boolean;
  email_provider?: {
    provider_name?: string;
    logo_key?: string;
    detection_status?: string;
    detection_method?: string;
  };
  created_at?: string;
  last_login?: string | null;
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
  ADMIN: {
    label: 'Admin',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
  },
  MANAGER: {
    label: 'Manager',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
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
  active: {
    label: 'Active',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  pending: {
    label: 'Pending',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    dotClass: 'bg-amber-500',
  },
  inactive: {
    label: 'Inactive',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    dotClass: 'bg-slate-400',
  },
  suspended: {
    label: 'Suspended',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    dotClass: 'bg-rose-500',
  },
};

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

export function getUserStatusValue(user: AdminUserRecord | null | undefined): string {
  if (user?.account_status && String(user.account_status).trim()) {
    return String(user.account_status).trim();
  }
  return user?.is_active === false ? 'Inactive' : 'Active';
}

export function getUserStatusMeta(status?: string): {
  label: string;
  badgeClass: string;
  dotClass: string;
} {
  const normalized = String(status || 'Active').trim().toLowerCase();
  if (normalized === 'deactivated' || normalized === 'disabled') {
    return STATUS_META.inactive;
  }
  return (
    STATUS_META[normalized] || {
      label: status ? String(status) : 'Active',
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
      dotClass: 'bg-slate-400',
    }
  );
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

export function formatUserDate(value?: string | null, fallback = '—'): string {
  if (!value) return fallback;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return parsed.toLocaleDateString();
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
