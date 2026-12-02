'use client';

import React, { useState, useEffect } from 'react';
import { Download } from 'lucide-react';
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
  const handleDeleteAccount = async () => {
    if (window.confirm('Are you sure you want to permanently delete your account? This action is irreversible.')) {
      try {
        setIsDeleting(true);
        await api.delete('/users/me');
        toast.success('Account deleted.');
        logout();
      } catch {
        toast.error('Failed to delete account.');
        setIsDeleting(false);
      }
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
          <h2 className="text-base font-bold text-slate-900">Export workspace data</h2>
          <p className="text-xs text-slate-500 mt-0.5 max-w-xl">
            Download a JSON copy of your profile, leads, campaigns, and search history.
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

      {/* Danger Zone */}
      <section className="bg-white border border-rose-200/80 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-rose-700">Delete account</h2>
          <p className="text-xs text-slate-500 mt-0.5 max-w-xl">
            Permanently remove your account and all workspace data. This action cannot be undone.
          </p>
        </div>
        <button
          onClick={handleDeleteAccount}
          disabled={isDeleting}
          type="button"
          className="shrink-0 rounded-xl bg-rose-600 hover:bg-rose-700 px-4 py-2 text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-50"
        >
          {isDeleting ? 'Deleting...' : 'Delete account'}
        </button>
      </section>
    </div>
  );
}
