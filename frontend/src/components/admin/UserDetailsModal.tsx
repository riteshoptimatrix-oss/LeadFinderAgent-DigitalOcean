'use client';

import React, { useEffect, useId, useState } from 'react';
import {
  X,
  Mail,
  Phone,
  Building2,
  MapPin,
  Calendar,
  Clock,
  LogIn,
  Target,
  Search,
  Zap,
  Send,
  Compass,
  MessageSquare,
  Copy,
  Check,
  Pencil,
  User,
  ShieldCheck,
  AlertCircle,
  RefreshCw,
  CalendarClock,
  KeyRound,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/src/lib/axios';
import { EmailProviderBadge } from '@/src/components/common/EmailProviderBadge';
import {
  AdminUserRecord,
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
  formatUserDate,
  formatUserDateTime,
  formatUserDateTooltip,
  getUserInitials,
  getUserPresenceMeta,
  getUserRoleKey,
  getUserRoleMeta,
  getUserStatusMeta,
  getUserStatusValue,
} from './userMeta';

interface UserDetailsModalProps {
  userId: string | null;
  isOpen: boolean;
  workspaceTimezone?: string | null;
  onClose: () => void;
  onImpersonate: (user: AdminUserRecord) => void;
  onEdit?: (user: AdminUserRecord) => void;
  onConfigureEasyAdServer?: (user: AdminUserRecord) => void;
  onConfigureAiXApi?: (user: AdminUserRecord) => void;
}

export default function UserDetailsModal({
  userId,
  isOpen,
  workspaceTimezone: propTimezone,
  onClose,
  onImpersonate,
  onEdit,
  onConfigureEasyAdServer,
  onConfigureAiXApi,
}: UserDetailsModalProps) {
  const headingId = useId();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['admin-user-details', userId],
    queryFn: async () => {
      if (!userId) return null;
      const res = await api.get(`/admin/users/${userId}`);
      return res.data;
    },
    enabled: isOpen && !!userId,
  });

  if (!isOpen || !userId) return null;

  const user: AdminUserRecord | undefined = data?.user;
  const stats = data?.stats;
  const emailConfigStatus = data?.email_config_status;
  const emailProvider = user?.email_provider;

  const initial = getUserInitials(user);
  const roleKey = getUserRoleKey(user);
  const roleMeta = getUserRoleMeta(user?.role);
  const statusVal = getUserStatusValue(user);
  const statusMeta = getUserStatusMeta(statusVal);
  const presenceMeta = getUserPresenceMeta(user);
  const effectiveTimezone = propTimezone || data?.workspace_timezone || user?.timezone || 'UTC';
  const isSuspendedOrInactive =
    statusVal.toLowerCase() === 'suspended' ||
    statusVal.toLowerCase() === 'invited' ||
    user?.is_active === false;

  const handleCopy = (value: string, key: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    toast.success('Copied to clipboard');
    setTimeout(() => setCopiedKey(null), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px] animate-in fade-in"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden animate-in slide-in-from-right duration-200"
      >
        {/* Header (Matches LeadDetailDrawer) */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 font-bold text-sm flex items-center justify-center shrink-0">
              {initial}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 id={headingId} className="text-base font-bold text-slate-900 truncate">
                  {user?.full_name || 'User Profile'}
                </h2>
                {user?.role && (
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${roleMeta.badgeClass}`}
                  >
                    {roleMeta.label}
                  </span>
                )}
                {user && (
                  <>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${statusMeta.badgeClass}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                      {statusMeta.label}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${presenceMeta.badgeClass}`}
                      title={`Last active: ${presenceMeta.relativeLabel}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${presenceMeta.dotClass}`} />
                      {presenceMeta.label}
                    </span>
                  </>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5 truncate">{user?.email || 'Loading account...'}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {user && onEdit && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEdit(user);
                }}
                className="px-3 py-1.5 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Edit</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close user details"
              className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {isLoading ? (
            <div className="space-y-5 animate-pulse">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-20 rounded-xl bg-slate-100 border border-slate-200" />
                ))}
              </div>
              <div className="h-40 rounded-xl bg-slate-100 border border-slate-200" />
              <div className="h-28 rounded-xl bg-slate-100 border border-slate-200" />
              <div className="h-36 rounded-xl bg-slate-100 border border-slate-200" />
            </div>
          ) : isError || !user ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-8 text-center space-y-3">
              <AlertCircle className="w-9 h-9 text-rose-500 mx-auto" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">Unable to load user details</h3>
                <p className="text-xs text-slate-500 mt-1">
                  Please check your connection and try loading this profile again.
                </p>
              </div>
              <button
                type="button"
                onClick={() => refetch()}
                className={PRIMARY_PILL_BUTTON_CLASS}
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          ) : (
            <>
              {/* A. Workspace Usage */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5" aria-hidden="true" /> A. Workspace Usage
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[
                    { label: 'Searches', value: stats?.total_searches || 0, dot: 'bg-blue-600', icon: Search },
                    { label: 'Leads', value: stats?.total_leads || 0, dot: 'bg-emerald-500', icon: Target },
                    { label: 'AI Analyses', value: stats?.total_ai_analyses || 0, dot: 'bg-amber-500', icon: Zap },
                    {
                      label: 'Campaigns',
                      value: (stats?.total_emails || 0) + (stats?.total_whatsapp || 0),
                      dot: 'bg-indigo-500',
                      icon: Send,
                    },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[11px] font-semibold text-slate-500 truncate">
                          {item.label}
                        </span>
                        <span className={`w-2 h-2 rounded-full shrink-0 ${item.dot}`} />
                      </div>
                      <div className="mt-1 text-lg font-bold tracking-tight text-slate-900 tabular-nums">
                        {Number(item.value).toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* B. Account & Contact Details */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5" aria-hidden="true" /> B. Account &amp; Contact Information
                </h3>
                <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Mail className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                      <span className="text-slate-500 w-20 shrink-0">Email</span>
                      <span className="font-medium text-slate-900 truncate">{user.email}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(user.email, 'email')}
                      className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer rounded-md hover:bg-slate-100"
                      aria-label="Copy email address"
                    >
                      {copiedKey === 'email' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Phone className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                      <span className="text-slate-500 w-20 shrink-0">Phone</span>
                      <span className="font-mono font-medium text-slate-900 truncate">
                        {user.mobile_number || 'Not provided'}
                      </span>
                    </div>
                    {user.mobile_number && (
                      <button
                        type="button"
                        onClick={() => handleCopy(user.mobile_number!, 'phone')}
                        className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer rounded-md hover:bg-slate-100"
                        aria-label="Copy mobile number"
                      >
                        {copiedKey === 'phone' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                    <span className="text-slate-500 w-20 shrink-0">Company</span>
                    <span className="font-medium text-slate-900 truncate">
                      {user.company_name || 'Not provided'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                    <span className="text-slate-500 w-20 shrink-0">Location</span>
                    <span className="font-medium text-slate-900 truncate">
                      {[user.state, user.country].filter(Boolean).join(', ') || 'Not specified'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-2.5 border-t border-slate-100">
                    <div className="flex items-start gap-2">
                      <Calendar className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" aria-hidden="true" />
                      <div>
                        <span className="text-[11px] text-slate-400 block">Registered ({effectiveTimezone})</span>
                        <span
                          className="font-semibold text-slate-800"
                          title={formatUserDateTooltip(user.created_at, effectiveTimezone)}
                        >
                          {formatUserDate(user.created_at, '—', effectiveTimezone)}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-start gap-2">
                      <Clock className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" aria-hidden="true" />
                      <div>
                        <span className="text-[11px] text-slate-400 block">Last Login ({effectiveTimezone})</span>
                        <span
                          className="font-semibold text-slate-800"
                          title={formatUserDateTooltip(user.last_login, effectiveTimezone)}
                        >
                          {formatUserDateTime(user.last_login, 'Never logged in', effectiveTimezone)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* C. Email Provider & SMTP Status */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5" aria-hidden="true" /> C. Email Provider &amp; SMTP Status
                </h3>
                <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <EmailProviderBadge
                      providerName={emailProvider?.provider_name}
                      logoKey={emailProvider?.logo_key}
                      detectionStatus={emailProvider?.detection_status}
                      detectionMethod={emailProvider?.detection_method}
                      showStatus
                    />
                    <p className="text-[11px] text-slate-500">
                      Registered email:{' '}
                      <span className="font-mono font-semibold text-slate-700">{user.email}</span>
                    </p>
                  </div>

                  <div className="sm:text-right shrink-0">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                      SMTP Status
                    </span>
                    {emailConfigStatus?.configured ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                        {emailConfigStatus.smtp_status === 'CONNECTED'
                          ? 'Connected'
                          : emailConfigStatus.smtp_status}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-full">
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                        Not Configured
                      </span>
                    )}
                  </div>
                </div>
              </section>

              {/* D. Module Permissions */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" /> D. Module Permissions
                  </h3>
                  {onConfigureEasyAdServer && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onConfigureEasyAdServer(user);
                      }}
                      className="text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
                    >
                      Configure EasyAdServer
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="p-3.5 rounded-xl border border-slate-200 bg-white flex items-center gap-3">
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                        user.easyadserver_access
                          ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                          : 'bg-slate-100 text-slate-400'
                      }`}
                    >
                      <Send className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-[11px] text-slate-500 block">EasyAdServer</span>
                      <span className="font-semibold text-slate-900 truncate block">
                        {user.easyadserver_access
                          ? user.easyadserver_token
                            ? 'Enabled (Token set)'
                            : 'Enabled (No token)'
                          : 'Disabled'}
                      </span>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 bg-white flex items-center gap-3">
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                        user.email_automation_access
                          ? 'bg-orange-50 text-orange-600 border border-orange-200'
                          : 'bg-slate-100 text-slate-400'
                      }`}
                    >
                      <Mail className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-[11px] text-slate-500 block">Email AI Agent</span>
                      <span className="font-semibold text-slate-900 truncate block">
                        {user.email_automation_access ? 'Enabled' : 'Disabled'}
                      </span>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 bg-white flex items-center gap-3">
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                        user.whatsapp_automation_access
                          ? 'bg-blue-50 text-blue-600 border border-blue-200'
                          : 'bg-slate-100 text-slate-400'
                      }`}
                    >
                      <MessageSquare className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-[11px] text-slate-500 block">WhatsApp Automation</span>
                      <span className="font-semibold text-slate-900 truncate block">
                        {user.whatsapp_automation_access ? 'Enabled' : 'Disabled'}
                      </span>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 bg-white flex items-center gap-3">
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                        user.cron_leadfinder_access
                          ? 'bg-sky-50 text-sky-600 border border-sky-200'
                          : 'bg-slate-100 text-slate-400'
                      }`}
                    >
                      <CalendarClock className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-[11px] text-slate-500 block">Cron LeadFinder</span>
                      <span className="font-semibold text-slate-900 truncate block">
                        {user.cron_leadfinder_access ? 'Enabled' : 'Disabled'}
                      </span>
                    </div>
                  </div>

                  <div className="sm:col-span-2 p-3.5 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                          user.ai_x_api?.status === 'active'
                            ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                            : user.ai_x_api?.status === 'revoked'
                              ? 'bg-rose-50 text-rose-600 border border-rose-200'
                              : 'bg-slate-100 text-slate-400'
                        }`}
                      >
                        <KeyRound className="w-4 h-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <span className="text-[11px] text-slate-500 block">AI_x API (Lead Export)</span>
                        <span className="font-semibold text-slate-900 truncate block">
                          {user.ai_x_api?.status === 'active'
                            ? `Active · ${(user.ai_x_api.total_leads_exported ?? 0).toLocaleString()} leads exported`
                            : user.ai_x_api?.status === 'revoked'
                              ? 'Revoked'
                              : 'Not Generated'}
                        </span>
                      </div>
                    </div>
                    {onConfigureAiXApi && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onConfigureAiXApi(user);
                        }}
                        className="text-xs font-semibold text-blue-600 hover:text-blue-700 shrink-0 cursor-pointer"
                      >
                        Manage Key
                      </button>
                    )}
                  </div>
                </div>
              </section>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div>
            {user && roleKey !== 'ADMIN' && (
              <button
                type="button"
                disabled={isSuspendedOrInactive}
                onClick={() => {
                  onClose();
                  onImpersonate(user);
                }}
                title={
                  isSuspendedOrInactive
                    ? 'Cannot impersonate an inactive or suspended account'
                    : 'Access workspace from this user perspective'
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <LogIn className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />
                <span>Login as User</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className={SECONDARY_PILL_BUTTON_CLASS}
            >
              Close
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
