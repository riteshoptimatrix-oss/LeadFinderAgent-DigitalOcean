'use client';

import React, { useState, useEffect } from 'react';
import { Download, ShieldAlert, Archive, Trash2, Loader2 } from 'lucide-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { useAuthStore } from '@/src/features/auth/store';
import { toast } from 'sonner';

export default function AccountSettings({ setHasUnsavedChanges }: { setHasUnsavedChanges: (val: boolean) => void }) {
  const queryClient = useQueryClient();
  const logout = useAuthStore((state) => state.logout);

  const { data: user } = useQuery({
    queryKey: ['userProfile'],
    queryFn: async () => {
      const res = await api.get('/users/me');
      return res.data;
    }
  });

  const [language, setLanguage] = useState('English (US)');
  const [timezone, setTimezone] = useState('UTC-08:00 (Pacific Time)');

  useEffect(() => {
    if (user) {
      if (user.language) setLanguage(user.language);
      if (user.timezone) setTimezone(user.timezone);
    }
  }, [user]);

  const updateMutation = useMutation({
    mutationFn: async (data: any) => {
      const res = await api.put('/users/me', data);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['userProfile'] });
      toast.success('Preferences updated.');
      setHasUnsavedChanges(false);
    }
  });

  const handleLanguageChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    setLanguage(val);
    updateMutation.mutate({ language: val });
  };

  const handleTimezoneChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    setTimezone(val);
    updateMutation.mutate({ timezone: val });
  };

  const [isExporting, setIsExporting] = useState(false);
  const handleExport = async () => {
    try {
      setIsExporting(true);
      const res = await api.get('/users/me/export');
      const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(res.data, null, 2));
      const downloadAnchorNode = document.createElement('a');
      downloadAnchorNode.setAttribute('href', dataStr);
      downloadAnchorNode.setAttribute('download', 'workspace_export.json');
      document.body.appendChild(downloadAnchorNode);
      downloadAnchorNode.click();
      downloadAnchorNode.remove();
      queryClient.invalidateQueries({ queryKey: ['securityLogs'] });
      toast.success('Export successful.');
    } catch {
      toast.error('Failed to export data.');
    } finally {
      setIsExporting(false);
    }
  };

  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  const isAdmin =
    user?.role?.toLowerCase() === 'admin' || user?.is_superuser === true;

  // Backup retention policy
  const { data: retentionPolicy } = useQuery({
    queryKey: ['backupRetention'],
    queryFn: async () => {
      try {
        const res = await api.get('/backup/retention');
        return res.data;
      } catch {
        return null;
      }
    },
    refetchOnWindowFocus: false,
  });

  const [retentionDays, setRetentionDays] = useState<number>(30);
  const [maxBackups, setMaxBackups] = useState<number>(10);

  useEffect(() => {
    if (retentionPolicy) {
      setRetentionDays(Number(retentionPolicy.retention_days ?? 30));
      setMaxBackups(Number(retentionPolicy.max_backups ?? 10));
    }
  }, [retentionPolicy]);

  const retentionMutation = useMutation({
    mutationFn: async () => {
      const res = await api.put('/backup/retention', {
        retention_days: retentionDays,
        max_backups: maxBackups,
      });
      return res.data;
    },
    onSuccess: () => {
      toast.success('Backup retention policy updated.');
      queryClient.invalidateQueries({ queryKey: ['backupRetention'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.detail || 'Failed to update backup retention.');
    },
  });

  const cleanupMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post('/backup/cleanup');
      return res.data;
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Expired backups pruned.');
      queryClient.invalidateQueries({ queryKey: ['backupRetention'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.detail || 'Failed to prune backups.');
    },
  });

  // Account deletion dependencies preview
  const { data: deletionPreview, isLoading: loadingDeletionPreview } = useQuery({
    queryKey: ['accountDeletionPreview'],
    queryFn: async () => {
      const res = await api.get('/users/me/deletion-preview');
      return res.data;
    },
    enabled: showDeleteConfirm && !isAdmin,
    refetchOnWindowFocus: false,
  });

  const handleDeleteAccount = async () => {
    if (isAdmin) {
      toast.error('Administrator accounts cannot be self-deleted.');
      return;
    }
    if (deleteConfirmText.trim() !== 'DELETE') {
      toast.error('Please type DELETE to confirm account deletion.');
      return;
    }
    try {
      setIsDeleting(true);
      await api.delete('/users/me');
      toast.success('Account deleted.');
      logout();
    } catch {
      toast.error('Failed to delete account.');
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Localization */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-5">
        <div>
          <h2 className="text-base font-bold text-slate-900">Localization</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Set your preferred display language and workspace timezone.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <label htmlFor="account-language" className="block text-xs font-semibold text-slate-800">
              Language
            </label>
            <select
              id="account-language"
              value={language}
              onChange={handleLanguageChange}
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm text-slate-900 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
            >
              <option>English (US)</option>
              <option>English (UK)</option>
              <option>Spanish</option>
              <option>French</option>
            </select>
            <p className="text-[11px] text-slate-400">Used for interface labels and date formatting.</p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="account-timezone" className="block text-xs font-semibold text-slate-800">
              Timezone
            </label>
            <select
              id="account-timezone"
              value={timezone}
              onChange={handleTimezoneChange}
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm text-slate-900 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
            >
              <option>UTC-08:00 (Pacific Time)</option>
              <option>UTC-05:00 (Eastern Time)</option>
              <option>UTC+00:00 (GMT)</option>
              <option>UTC+05:30 (IST)</option>
            </select>
            <p className="text-[11px] text-slate-400">Applies to scheduled campaigns and activity logs.</p>
          </div>
        </div>
      </section>

      {/* Data Management */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">Export personal account data</h2>
          <p className="text-xs text-slate-500 mt-0.5 max-w-xl">
            Download a JSON copy of your own profile and account-scoped records. Every export is recorded in Security Activity.
          </p>
        </div>
        <button
          onClick={handleExport}
          disabled={isExporting}
          type="button"
          className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
        >
          <Download className="h-3.5 w-3.5 text-slate-500" />
          <span>{isExporting ? 'Exporting...' : 'Export data'}</span>
        </button>
      </section>

      {/* Backup Retention Policy */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Archive className="w-4 h-4 text-blue-600" />
              <span>Backup Retention Policy</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Controls how long server backup snapshots are retained before automatic or manual pruning.
            </p>
          </div>
          {retentionPolicy && (
            <span className="px-3 py-1 rounded-full bg-slate-50 border border-slate-200/80 text-[11px] font-semibold text-slate-600 self-start sm:self-auto">
              {retentionPolicy.backup_count ?? 0} archive(s) on server
            </span>
          )}
        </div>

        {isAdmin ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="backup-retention-days" className="block text-xs font-semibold text-slate-800">
                  Retention period (days)
                </label>
                <input
                  id="backup-retention-days"
                  type="number"
                  min={1}
                  max={365}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(Math.max(1, Math.min(365, Number(e.target.value) || 1)))}
                  className="w-full rounded-xl border border-slate-200 bg-white py-2 px-3.5 text-sm text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                />
                <p className="text-[11px] text-slate-400">Backups older than this are eligible for pruning (1–365 days).</p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="backup-max-count" className="block text-xs font-semibold text-slate-800">
                  Maximum backup snapshots
                </label>
                <input
                  id="backup-max-count"
                  type="number"
                  min={1}
                  max={100}
                  value={maxBackups}
                  onChange={(e) => setMaxBackups(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
                  className="w-full rounded-xl border border-slate-200 bg-white py-2 px-3.5 text-sm text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                />
                <p className="text-[11px] text-slate-400">Maximum number of recent archives retained (1–100).</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => cleanupMutation.mutate()}
                disabled={cleanupMutation.isPending}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
              >
                {cleanupMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5 text-slate-500" />}
                <span>Prune expired backups</span>
              </button>
              <button
                type="button"
                onClick={() => retentionMutation.mutate()}
                disabled={retentionMutation.isPending}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                {retentionMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save retention policy</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200/70 bg-slate-50/60 px-4 py-3 text-xs text-slate-600">
            Workspace backup archives are retained for up to{' '}
            <strong className="text-slate-900">{retentionDays} days</strong> (maximum{' '}
            <strong className="text-slate-900">{maxBackups} snapshots</strong>), managed by your workspace administrator.
          </div>
        )}
      </section>

      {/* Danger Zone */}
      <section className="bg-white border border-rose-200/80 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-rose-700">Delete account</h2>
            <p className="text-xs text-slate-500 mt-0.5 max-w-xl">
              Permanently removes your user login and personal settings. Assigned workspace leads and audit logs remain governed by workspace retention rules.
            </p>
          </div>
          {isAdmin ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-semibold shrink-0">
              <ShieldAlert className="w-3.5 h-3.5 text-slate-500" />
              Protected (Admin Account)
            </span>
          ) : (
            <button
              onClick={() => setShowDeleteConfirm((v) => !v)}
              type="button"
              className="shrink-0 rounded-xl bg-rose-600 hover:bg-rose-700 px-4 py-2 text-xs font-semibold text-white transition-colors cursor-pointer"
            >
              {showDeleteConfirm ? 'Cancel' : 'Delete account'}
            </button>
          )}
        </div>

        {isAdmin && (
          <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200/70 rounded-xl px-3.5 py-2.5">
            Administrator accounts cannot be self-deleted from Settings to prevent losing workspace access. Transfer admin ownership via User Management first.
          </p>
        )}

        {!isAdmin && showDeleteConfirm && (
          <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-4 space-y-3">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-rose-900">
                Account deletion dependencies &amp; impact:
              </p>
              {loadingDeletionPreview ? (
                <p className="text-[11px] text-rose-700">Checking account dependencies...</p>
              ) : (
                <ul className="text-[11px] text-rose-800 space-y-0.5 list-disc list-inside">
                  <li>
                    <strong>{deletionPreview?.dependencies?.leads ?? 0}</strong> lead(s) and{' '}
                    <strong>{deletionPreview?.dependencies?.search_jobs ?? 0}</strong> search job(s) owned by your account will be deleted.
                  </li>
                  <li>
                    Personal Mail/WhatsApp credentials and settings will be permanently removed.
                  </li>
                  <li>
                    Existing server backups expire per the workspace retention policy ({retentionDays} days).
                  </li>
                </ul>
              )}
            </div>

            <p className="text-xs text-rose-900 leading-relaxed">
              This action immediately revokes your session and cannot be undone. Type <strong>DELETE</strong> below to confirm:
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="Type DELETE to confirm"
                className="flex-1 rounded-xl border border-rose-200 bg-white py-2 px-3.5 text-xs text-slate-900 outline-none focus:border-rose-400"
              />
              <button
                type="button"
                onClick={handleDeleteAccount}
                disabled={isDeleting || deleteConfirmText.trim() !== 'DELETE'}
                className="rounded-xl bg-rose-600 hover:bg-rose-700 px-4 py-2 text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isDeleting ? 'Deleting...' : 'Confirm permanent deletion'}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
