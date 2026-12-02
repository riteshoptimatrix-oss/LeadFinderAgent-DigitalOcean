'use client';

import React, { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { KeyRound, Lock, Activity, Fingerprint, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

const passwordSchema = z.object({
  old_password: z.string().min(1, 'Current password is required'),
  new_password: z.string().min(8, 'Password must be at least 8 characters'),
  confirm_password: z.string().min(1, 'Please confirm your new password'),
}).refine((data) => data.new_password === data.confirm_password, {
  message: "Passwords don't match",
  path: ['confirm_password'],
});

type PasswordFormValues = z.infer<typeof passwordSchema>;

export default function SecuritySettings({ setHasUnsavedChanges }: { setHasUnsavedChanges: (val: boolean) => void }) {
  const queryClient = useQueryClient();

  const { data: securityLogs, isLoading: loadingLogs } = useQuery({
    queryKey: ['securityLogs'],
    queryFn: async () => {
      const res = await api.get('/users/me/security-logs');
      return res.data;
    }
  });

  const { register, handleSubmit, watch, formState: { errors, isDirty }, reset } = useForm<PasswordFormValues>({
    resolver: zodResolver(passwordSchema),
  });

  const newPassword = watch('new_password', '');

  const getPasswordStrength = (pw: string) => {
    if (!pw) return 0;
    let score = 0;
    if (pw.length >= 8) score += 25;
    if (pw.length >= 12) score += 25;
    if (/[A-Z]/.test(pw)) score += 15;
    if (/[0-9]/.test(pw)) score += 15;
    if (/[^A-Za-z0-9]/.test(pw)) score += 20;
    return Math.min(100, score);
  };

  const strength = getPasswordStrength(newPassword);

  const getStrengthColor = (score: number) => {
    if (score < 40) return 'bg-rose-500';
    if (score < 70) return 'bg-amber-500';
    return 'bg-emerald-500';
  };

  const getStrengthLabel = (score: number) => {
    if (score === 0) return '';
    if (score < 40) return 'Weak';
    if (score < 70) return 'Good';
    return 'Strong';
  };

  useEffect(() => {
    setHasUnsavedChanges(isDirty);
  }, [isDirty, setHasUnsavedChanges]);

  const pwMutation = useMutation({
    mutationFn: async (data: any) => {
      const res = await api.post('/users/change-password', data);
      return res.data;
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Password updated successfully');
      reset();
      setHasUnsavedChanges(false);
      queryClient.invalidateQueries({ queryKey: ['securityLogs'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.detail || 'Failed to change password.');
    }
  });

  const onSubmit = (data: PasswordFormValues) => {
    pwMutation.mutate({
      old_password: data.old_password,
      new_password: data.new_password
    });
  };

  useEffect(() => {
    const handleGlobalSave = (e: Event) => {
      const customEvent = e as CustomEvent<{ tab?: string }>;
      if (customEvent.detail?.tab === 'security') {
        handleSubmit(onSubmit)();
      }
    };
    const handleGlobalReset = (e: Event) => {
      const customEvent = e as CustomEvent<{ tab?: string }>;
      if (customEvent.detail?.tab === 'security') {
        reset();
      }
    };

    window.addEventListener('save-active-settings-tab', handleGlobalSave);
    window.addEventListener('reset-active-settings-tab', handleGlobalReset);
    return () => {
      window.removeEventListener('save-active-settings-tab', handleGlobalSave);
      window.removeEventListener('reset-active-settings-tab', handleGlobalReset);
    };
  }, [handleSubmit, reset]);

  return (
    <div className="space-y-4">
      {/* Change Password */}
      <form onSubmit={handleSubmit(onSubmit)}>
        <section className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-5">
          <div>
            <h2 className="text-base font-bold text-slate-900">Change password</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Use a strong password with at least 8 characters.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="space-y-1.5">
              <label htmlFor="sec-old-pw" className="block text-xs font-semibold text-slate-800">
                Current password
              </label>
              <input
                id="sec-old-pw"
                type="password"
                autoComplete="current-password"
                {...register('old_password')}
                className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm text-slate-900 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
              />
              {errors.old_password && <p className="text-[11px] text-rose-600">{errors.old_password.message}</p>}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sec-new-pw" className="block text-xs font-semibold text-slate-800">
                New password
              </label>
              <input
                id="sec-new-pw"
                type="password"
                autoComplete="new-password"
                {...register('new_password')}
                className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm text-slate-900 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
              />
              {newPassword && (
                <div className="pt-1 space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Strength</span>
                    <span className={`font-semibold ${strength < 40 ? 'text-rose-600' : strength < 70 ? 'text-amber-600' : 'text-emerald-600'}`}>
                      {getStrengthLabel(strength)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div className={`h-full transition-all duration-300 ${getStrengthColor(strength)}`} style={{ width: `${strength}%` }} />
                  </div>
                </div>
              )}
              {errors.new_password && <p className="text-[11px] text-rose-600">{errors.new_password.message}</p>}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sec-confirm-pw" className="block text-xs font-semibold text-slate-800">
                Confirm new password
              </label>
              <input
                id="sec-confirm-pw"
                type="password"
                autoComplete="new-password"
                {...register('confirm_password')}
                className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm text-slate-900 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
              />
              {errors.confirm_password && <p className="text-[11px] text-rose-600">{errors.confirm_password.message}</p>}
            </div>
          </div>
        </section>
      </form>

      {/* Two-Factor Authentication */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">Two-factor authentication</h2>
          <p className="text-xs text-slate-500 mt-0.5 max-w-xl">
            Add an extra layer of security with a verification code from an authenticator app.
          </p>
        </div>
        <button
          type="button"
          className="shrink-0 px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
        >
          Enable 2FA
        </button>
      </section>

      {/* Data Privacy & Compliance */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">Privacy &amp; compliance</h2>
          <p className="text-xs text-slate-500 mt-0.5">Control data retention and anonymous workspace telemetry.</p>
        </div>

        <div className="divide-y divide-slate-100">
          <div className="flex items-center justify-between gap-4 py-3 first:pt-0">
            <div>
              <h3 className="text-xs font-semibold text-slate-800">Strict GDPR compliance mode</h3>
              <p className="text-[11px] text-slate-400 mt-0.5 max-w-xl">
                Automatically drop PII from European regions and enforce retention limits.
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input type="checkbox" className="sr-only peer" defaultChecked />
              <div className="w-10 h-5.5 bg-slate-200 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-blue-500/20 rounded-full peer peer-checked:after:translate-x-4.5 peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4.5 after:w-4.5 after:transition-all peer-checked:bg-blue-600" />
            </label>
          </div>

          <div className="flex items-center justify-between gap-4 pt-3">
            <div>
              <h3 className="text-xs font-semibold text-slate-800">Workspace telemetry</h3>
              <p className="text-[11px] text-slate-400 mt-0.5 max-w-xl">
                Share anonymous usage metrics to improve scraping reliability.
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input type="checkbox" className="sr-only peer" />
              <div className="w-10 h-5.5 bg-slate-200 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-blue-500/20 rounded-full peer peer-checked:after:translate-x-4.5 peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4.5 after:w-4.5 after:transition-all peer-checked:bg-blue-600" />
            </label>
          </div>
        </div>
      </section>

      {/* Security Activity Log */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">Security activity</h2>
          <p className="text-xs text-slate-500 mt-0.5">Recent authentication and security events on your account.</p>
        </div>

        {loadingLogs ? (
          <div className="flex justify-center py-8">
            <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {securityLogs?.map((log: any, idx: number) => {
              let Icon = Activity;
              let color = 'text-slate-600';
              let bg = 'bg-slate-50';

              if (log.action?.includes('Login')) {
                Icon = Fingerprint;
                color = 'text-emerald-600';
                bg = 'bg-emerald-50';
              } else if (log.action?.includes('Password')) {
                Icon = KeyRound;
                color = 'text-blue-600';
                bg = 'bg-blue-50';
              } else if (log.action?.includes('Export')) {
                Icon = Lock;
                color = 'text-amber-600';
                bg = 'bg-amber-50';
              }

              return (
                <li key={log._id || log.id || idx} className="flex items-center justify-between py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center gap-3">
                    <div className={`h-9 w-9 rounded-full ${bg} border border-slate-200/60 flex items-center justify-center shrink-0`}>
                      <Icon className={`h-4 w-4 ${color}`} />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-900">{log.action}</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        IP: {log.ip_address || 'Unknown'} · {new Date(log.created_at).toLocaleString()}
                      </p>
                    </div>
                  </div>
                </li>
              );
            })}
            {(!securityLogs || securityLogs.length === 0) && (
              <li className="py-8 text-center text-xs text-slate-400">
                No security activity found.
              </li>
            )}
          </ul>
        )}
      </section>
    </div>
  );
}
