'use client';

import React, { useCallback, useEffect, useId, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import api from '@/src/lib/axios';
import { getErrorMessage } from '@/src/lib/utils';
import {
  AdminUserRecord,
  SECONDARY_PILL_BUTTON_CLASS,
  formatUserDateTime,
  formatUserDateTooltip,
  getUserId,
  getUserRoleMeta,
} from './userMeta';

interface AIXKeyRecord {
  id: string;
  user_id: string;
  key_prefix: string;
  key_last4?: string | null;
  masked_key: string;
  status: 'active' | 'revoked' | string;
  created_at?: string | null;
  updated_at?: string | null;
  last_used_at?: string | null;
  revoked_at?: string | null;
  created_by_admin_email?: string | null;
  revoked_by_admin_email?: string | null;
  total_requests: number;
  total_leads_exported: number;
}

interface AIXUsageLog {
  id: string;
  endpoint: string;
  request_method: string;
  request_status: number;
  leads_exported: number;
  ip_address: string;
  created_at?: string | null;
}

interface AIXApiDetailsResponse {
  has_key: boolean;
  status: 'active' | 'revoked' | 'not_configured' | string;
  key_record: AIXKeyRecord | null;
  stats: {
    total_requests: number;
    successful_requests: number;
    failed_requests: number;
    total_leads_exported: number;
    last_used_at?: string | null;
  };
  recent_logs: AIXUsageLog[];
  workspace_timezone?: string | null;
}

interface AiXApiManagementModalProps {
  user: AdminUserRecord | null;
  isOpen: boolean;
  workspaceTimezone?: string | null;
  onClose: () => void;
  onUpdated: () => void;
}

export default function AiXApiManagementModal({
  user,
  isOpen,
  workspaceTimezone: propTimezone,
  onClose,
  onUpdated,
}: AiXApiManagementModalProps) {
  const headingId = useId();
  const [loading, setLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState<'generate' | 'regenerate' | 'revoke' | null>(null);
  const [confirmAction, setConfirmAction] = useState<'regenerate' | 'revoke' | null>(null);
  const [details, setDetails] = useState<AIXApiDetailsResponse | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<string | null>(null);

  const userId = getUserId(user);

  const fetchDetails = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    setErrorText(null);
    try {
      const res = await api.get(`/admin/users/${userId}/ai-x-api`);
      setDetails(res.data);
    } catch (err: unknown) {
      setErrorText(getErrorMessage(err, 'Failed to load AI_x API details.'));
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (isOpen && userId) {
      setRevealedKey(null);
      setConfirmAction(null);
      setCopiedTarget(null);
      fetchDetails();
    }
  }, [isOpen, userId, fetchDetails]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !actionBusy) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isOpen, actionBusy, onClose]);

  if (!isOpen || !user) return null;

  const effectiveTz = propTimezone || details?.workspace_timezone || user.timezone || 'UTC';
  const roleMeta = getUserRoleMeta(user.role);
  const keyRecord = details?.key_record || null;
  const apiStatus = String(details?.status || user.ai_x_api?.status || 'not_configured').toLowerCase();
  const isActive = apiStatus === 'active';
  const isRevoked = apiStatus === 'revoked';

  const handleCopy = async (value: string, label: string, keyTag: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTarget(keyTag);
      toast.success(`${label} copied to clipboard`);
      setTimeout(() => setCopiedTarget((prev) => (prev === keyTag ? null : prev)), 2000);
    } catch {
      toast.error('Unable to copy to clipboard');
    }
  };

  const handleGenerate = async () => {
    if (!userId || actionBusy) return;
    setActionBusy('generate');
    try {
      const res = await api.post(`/admin/users/${userId}/ai-x-api/generate`);
      setDetails(res.data);
      if (res.data?.api_key) {
        setRevealedKey(res.data.api_key);
      }
      toast.success(res.data?.message || 'AI_x API key generated.');
      onUpdated();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to generate AI_x API key.'));
    } finally {
      setActionBusy(null);
    }
  };

  const handleRegenerate = async () => {
    if (!userId || actionBusy) return;
    setActionBusy('regenerate');
    try {
      const res = await api.post(`/admin/users/${userId}/ai-x-api/regenerate`);
      setDetails(res.data);
      if (res.data?.api_key) {
        setRevealedKey(res.data.api_key);
      }
      setConfirmAction(null);
      toast.success(res.data?.message || 'AI_x API key regenerated.');
      onUpdated();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to regenerate AI_x API key.'));
    } finally {
      setActionBusy(null);
    }
  };

  const handleRevoke = async () => {
    if (!userId || actionBusy) return;
    setActionBusy('revoke');
    try {
      const res = await api.post(`/admin/users/${userId}/ai-x-api/revoke`);
      setDetails(res.data);
      setRevealedKey(null);
      setConfirmAction(null);
      toast.success(res.data?.message || 'AI_x API key revoked.');
      onUpdated();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to revoke AI_x API key.'));
    } finally {
      setActionBusy(null);
    }
  };

  const stats = details?.stats || {
    total_requests: user.ai_x_api?.total_requests ?? 0,
    successful_requests: 0,
    failed_requests: 0,
    total_leads_exported: user.ai_x_api?.total_leads_exported ?? 0,
    last_used_at: user.ai_x_api?.last_used_at ?? null,
  };

  const createdAtVal = keyRecord?.created_at ?? user.ai_x_api?.created_at ?? null;
  const lastUsedVal = stats.last_used_at ?? keyRecord?.last_used_at ?? user.ai_x_api?.last_used_at ?? null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in"
      onClick={() => {
        if (!actionBusy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-slate-200/80 rounded-3xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0 bg-slate-50/70">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200/80 text-blue-600 flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 id={headingId} className="text-base font-bold text-slate-900">
                  AI_x API Management
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                    isActive
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : isRevoked
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isActive
                        ? 'bg-emerald-500'
                        : isRevoked
                          ? 'bg-rose-500'
                          : 'bg-slate-400'
                    }`}
                  />
                  {isActive ? 'Active' : isRevoked ? 'Revoked' : 'Not Generated'}
                </span>
              </div>
              <p className="text-xs text-slate-500 truncate mt-0.5">
                Per-user Bearer API key &amp; lead export telemetry for external integrations.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(actionBusy)}
            aria-label="Close modal"
            className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {/* User Identity Card */}
          <div className="p-4 rounded-2xl bg-slate-50/70 border border-slate-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-slate-900 text-sm truncate">
                  {user.full_name || 'Unnamed User'}
                </span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${roleMeta.badgeClass}`}>
                  {roleMeta.label}
                </span>
              </div>
              <div className="text-xs text-slate-500 truncate">{user.email}</div>
            </div>
            <div className="flex items-center gap-1.5 bg-white border border-slate-200/80 rounded-xl px-2.5 py-1.5 shrink-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">User ID</span>
              <code className="text-[11px] font-mono text-slate-800">{userId}</code>
              <button
                type="button"
                onClick={() => handleCopy(userId, 'User ID', 'user-id')}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Copy User ID"
              >
                {copiedTarget === 'user-id' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {loading && !details ? (
            <div className="space-y-4 animate-pulse">
              <div className="h-24 rounded-2xl bg-slate-100 border border-slate-200" />
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-16 rounded-xl bg-slate-100 border border-slate-200" />
                ))}
              </div>
              <div className="h-32 rounded-2xl bg-slate-100 border border-slate-200" />
            </div>
          ) : errorText ? (
            <div className="p-6 rounded-2xl border border-rose-200 bg-rose-50/50 text-center space-y-3">
              <ShieldAlert className="w-8 h-8 text-rose-500 mx-auto" />
              <p className="text-xs font-medium text-rose-800">{errorText}</p>
              <button
                type="button"
                onClick={fetchDetails}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
            </div>
          ) : (
            <>
              {/* One-Time Plaintext API Key Reveal Banner */}
              {revealedKey && (
                <div className="p-4 rounded-2xl border-2 border-emerald-300 bg-emerald-50/70 space-y-2.5 animate-in fade-in">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                    <div className="text-xs text-emerald-950">
                      <p className="font-bold">Save this API Key now — shown only once</p>
                      <p className="text-emerald-800 mt-0.5">
                        Only the SHA-256 hash is stored in the database. Once you close this window, the full key cannot be retrieved again.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <code className="flex-1 px-3 py-2 rounded-xl bg-white border border-emerald-200 font-mono text-xs text-slate-900 break-all select-all">
                      {revealedKey}
                    </code>
                    <button
                      type="button"
                      onClick={() => handleCopy(revealedKey, 'API Key', 'raw-key')}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer shrink-0"
                    >
                      {copiedTarget === 'raw-key' ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy API Key</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}

              {/* Current API Key Card */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    API Key &amp; Lifecycle
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    Endpoint: GET /api/v1/ai-x/leads
                  </span>
                </div>

                {keyRecord ? (
                  <>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                      <div className="min-w-0">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                          {revealedKey ? 'Stored Key Identifier (Masked)' : 'API Key (Masked)'}
                        </span>
                        <code className="text-xs font-mono font-semibold text-slate-800 break-all">
                          {keyRecord.masked_key}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopy(
                            revealedKey || keyRecord.masked_key,
                            revealedKey ? 'API Key' : 'Masked Key Prefix',
                            'masked-key'
                          )
                        }
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer shrink-0"
                      >
                        {copiedTarget === 'masked-key' ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 text-slate-500" />
                            <span>{revealedKey ? 'Copy API Key' : 'Copy Key ID'}</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50/60 border border-slate-100">
                        <Clock className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                        <div>
                          <span className="text-[11px] text-slate-400 block">Created At</span>
                          <span
                            className="font-semibold text-slate-800"
                            title={formatUserDateTooltip(createdAtVal, effectiveTz)}
                          >
                            {formatUserDateTime(createdAtVal, '—', effectiveTz)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50/60 border border-slate-100">
                        <Activity className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                        <div>
                          <span className="text-[11px] text-slate-400 block">Last Used At</span>
                          <span
                            className="font-semibold text-slate-800"
                            title={formatUserDateTooltip(lastUsedVal, effectiveTz)}
                          >
                            {formatUserDateTime(lastUsedVal, 'Never used', effectiveTz)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {isRevoked && keyRecord.revoked_at && (
                      <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200/80 rounded-xl px-3 py-2">
                        Revoked at{' '}
                        <strong>{formatUserDateTime(keyRecord.revoked_at, '—', effectiveTz)}</strong>
                        {keyRecord.revoked_by_admin_email
                          ? ` by ${keyRecord.revoked_by_admin_email}`
                          : ''}
                        . External requests using that key are immediately rejected with HTTP 403.
                      </div>
                    )}
                  </>
                ) : (
                  <div className="p-5 rounded-xl bg-slate-50/80 border border-dashed border-slate-300 text-center space-y-2">
                    <Sparkles className="w-6 h-6 text-blue-500 mx-auto" />
                    <p className="text-xs font-semibold text-slate-800">
                      No AI_x API key has been generated for this user yet.
                    </p>
                    <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                      Generate a dedicated Bearer API key to allow an external application to fetch this user&apos;s leads securely.
                    </p>
                  </div>
                )}

                {/* Confirmation Banner for Destructive Actions */}
                {confirmAction && (
                  <div
                    className={`p-3.5 rounded-xl border space-y-2.5 animate-in fade-in ${
                      confirmAction === 'revoke'
                        ? 'bg-rose-50 border-rose-200'
                        : 'bg-amber-50 border-amber-200'
                    }`}
                  >
                    <div className="flex items-start gap-2 text-xs">
                      <AlertTriangle
                        className={`w-4 h-4 mt-0.5 shrink-0 ${
                          confirmAction === 'revoke' ? 'text-rose-600' : 'text-amber-600'
                        }`}
                      />
                      <div className={confirmAction === 'revoke' ? 'text-rose-900' : 'text-amber-950'}>
                        <p className="font-bold">
                          {confirmAction === 'revoke'
                            ? 'Confirm API Key Revocation?'
                            : 'Confirm API Key Regeneration?'}
                        </p>
                        <p className="mt-0.5 opacity-90">
                          {confirmAction === 'revoke'
                            ? 'Revoking immediately blocks all external projects using the current key. You can generate a new key anytime.'
                            : 'Regenerating immediately revokes the current active key and issues a brand-new key. External projects must update to the new key.'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={Boolean(actionBusy)}
                        onClick={() => setConfirmAction(null)}
                        className="px-3 py-1.5 rounded-full bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(actionBusy)}
                        onClick={confirmAction === 'revoke' ? handleRevoke : handleRegenerate}
                        className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold text-white cursor-pointer disabled:opacity-50 ${
                          confirmAction === 'revoke'
                            ? 'bg-rose-600 hover:bg-rose-700'
                            : 'bg-amber-600 hover:bg-amber-700'
                        }`}
                      >
                        {actionBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : confirmAction === 'revoke' ? (
                          <ShieldOff className="w-3.5 h-3.5" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {confirmAction === 'revoke' ? 'Yes, Revoke API' : 'Yes, Regenerate Key'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {!isActive && (
                    <button
                      type="button"
                      disabled={Boolean(actionBusy)}
                      onClick={handleGenerate}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs transition-all cursor-pointer disabled:opacity-50"
                    >
                      {actionBusy === 'generate' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <KeyRound className="w-3.5 h-3.5" />
                      )}
                      <span>Generate API</span>
                    </button>
                  )}

                  {isActive && (
                    <>
                      <button
                        type="button"
                        disabled={Boolean(actionBusy)}
                        onClick={() => setConfirmAction('regenerate')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Regenerate API Key</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(actionBusy)}
                        onClick={() => setConfirmAction('revoke')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
                      >
                        <ShieldOff className="w-3.5 h-3.5" />
                        <span>Revoke API</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Usage Statistics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                  <span className="text-[11px] font-semibold text-slate-500 block truncate">
                    Leads Exported
                  </span>
                  <span className="mt-1 text-lg font-bold text-blue-700 tabular-nums block">
                    {Number(stats.total_leads_exported || 0).toLocaleString()}
                  </span>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                  <span className="text-[11px] font-semibold text-slate-500 block truncate">
                    Total Requests
                  </span>
                  <span className="mt-1 text-lg font-bold text-slate-900 tabular-nums block">
                    {Number(stats.total_requests || 0).toLocaleString()}
                  </span>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                  <span className="text-[11px] font-semibold text-slate-500 block truncate">
                    Successful (2xx)
                  </span>
                  <span className="mt-1 text-lg font-bold text-emerald-700 tabular-nums block">
                    {Number(stats.successful_requests || 0).toLocaleString()}
                  </span>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                  <span className="text-[11px] font-semibold text-slate-500 block truncate">
                    Rejected / Failed
                  </span>
                  <span className="mt-1 text-lg font-bold text-rose-700 tabular-nums block">
                    {Number(stats.failed_requests || 0).toLocaleString()}
                  </span>
                </div>
              </div>

              {/* Recent Usage Activity Logs */}
              <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
                  <div className="flex items-center gap-2">
                    <Database className="w-3.5 h-3.5 text-slate-500" />
                    <span className="text-xs font-bold text-slate-800">
                      Recent API Usage Logs
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={fetchDetails}
                    disabled={loading}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>

                {details?.recent_logs && details.recent_logs.length > 0 ? (
                  <div className="overflow-x-auto max-h-52 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50/80 text-[10px] font-bold text-slate-500 uppercase tracking-wider sticky top-0">
                        <tr>
                          <th className="px-3.5 py-2 border-b border-slate-100">Time</th>
                          <th className="px-3.5 py-2 border-b border-slate-100">Status</th>
                          <th className="px-3.5 py-2 border-b border-slate-100">Leads</th>
                          <th className="px-3.5 py-2 border-b border-slate-100">IP Address</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {details.recent_logs.map((log) => {
                          const ok = log.request_status >= 200 && log.request_status < 300;
                          return (
                            <tr key={log.id} className="hover:bg-slate-50/60">
                              <td className="px-3.5 py-2 whitespace-nowrap text-slate-700">
                                {formatUserDateTime(log.created_at, '—', effectiveTz)}
                              </td>
                              <td className="px-3.5 py-2 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                    ok
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : 'bg-rose-50 text-rose-700 border-rose-200'
                                  }`}
                                >
                                  HTTP {log.request_status}
                                </span>
                              </td>
                              <td className="px-3.5 py-2 whitespace-nowrap font-semibold text-slate-800 tabular-nums">
                                {log.leads_exported.toLocaleString()}
                              </td>
                              <td className="px-3.5 py-2 whitespace-nowrap font-mono text-[11px] text-slate-500">
                                {log.ip_address}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="px-4 py-6 text-center text-xs text-slate-400">
                    No API requests recorded for this user yet.
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>Keys are hashed with SHA-256 and strictly user-isolated.</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(actionBusy)}
            className={SECONDARY_PILL_BUTTON_CLASS}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
