'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import {
  Loader2,
  Building2,
  Phone,
  Mail,
  User as UserIcon,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuthStore } from '@/src/features/auth/store';

const profileSchema = z.object({
  full_name: z.string().min(2, 'Full name must be at least 2 characters').optional().or(z.literal('')),
  company_name: z.string().optional().or(z.literal('')),
  mobile_number: z.string().optional().or(z.literal('')),
  role: z.string().optional(),
  avatar: z.string().optional(),
});

type ProfileFormValues = z.infer<typeof profileSchema>;

function formatRoleLabel(role?: string | null): string {
  if (!role) return 'User';
  const upper = role.toUpperCase();
  if (upper === 'ADMIN') return 'Administrator';
  return role.charAt(0).toUpperCase() + role.slice(1).toLowerCase();
}

export default function ProfileSettings({ setHasUnsavedChanges }: { setHasUnsavedChanges: (val: boolean) => void }) {
  const queryClient = useQueryClient();
  const authUser = useAuthStore((state) => state.user);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data: user, isLoading } = useQuery({
    queryKey: ['userProfile'],
    queryFn: async () => {
      const res = await api.get('/users/me');
      return res.data;
    }
  });

  const userRole = (user?.role || authUser?.role || '')?.toLowerCase();
  const isAdmin = userRole === 'admin' || user?.is_superuser === true;

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isDirty }
  } = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    values: {
      full_name: user?.full_name || '',
      company_name: user?.company_name || '',
      mobile_number: user?.mobile_number || '',
      role: user?.role || 'USER',
      avatar: user?.avatar || '',
    }
  });

  useEffect(() => {
    setHasUnsavedChanges(isDirty);
  }, [isDirty, setHasUnsavedChanges]);

  const mutation = useMutation({
    mutationFn: async (data: ProfileFormValues) => {
      const res = await api.put('/users/me', data);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['userProfile'] });
      toast.success('Profile updated successfully.');
      setHasUnsavedChanges(false);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.detail || 'Failed to update profile.');
    }
  });

  const onSubmit = (data: ProfileFormValues) => {
    const payload = { ...data };
    if (!isAdmin) {
      delete payload.role;
    }
    mutation.mutate(payload);
  };

  useEffect(() => {
    const handleGlobalSave = (e: Event) => {
      const customEvent = e as CustomEvent<{ tab?: string }>;
      if (customEvent.detail?.tab === 'profile') {
        handleSubmit(onSubmit)();
      }
    };
    const handleGlobalReset = (e: Event) => {
      const customEvent = e as CustomEvent<{ tab?: string }>;
      if (customEvent.detail?.tab === 'profile') {
        reset({
          full_name: user?.full_name || '',
          company_name: user?.company_name || '',
          mobile_number: user?.mobile_number || '',
          role: user?.role || 'USER',
          avatar: user?.avatar || '',
        });
      }
    };

    window.addEventListener('save-active-settings-tab', handleGlobalSave);
    window.addEventListener('reset-active-settings-tab', handleGlobalReset);
    return () => {
      window.removeEventListener('save-active-settings-tab', handleGlobalSave);
      window.removeEventListener('reset-active-settings-tab', handleGlobalReset);
    };
  }, [handleSubmit, reset, user, isAdmin]);

  const watchedFullName = watch('full_name');
  const watchedCompany = watch('company_name');
  const watchedPhone = watch('mobile_number');
  const watchedAvatar = watch('avatar');
  const watchedRole = watch('role');

  const completionPct = useMemo(() => {
    const fields = [
      Boolean(watchedFullName?.trim()),
      Boolean(user?.email?.trim()),
      Boolean(watchedCompany?.trim()),
      Boolean(watchedPhone?.trim()),
      Boolean(watchedAvatar?.trim()),
    ];
    const filled = fields.filter(Boolean).length;
    return Math.round((filled / fields.length) * 100);
  }, [watchedFullName, user?.email, watchedCompany, watchedPhone, watchedAvatar]);

  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1024 * 1024) {
      toast.error('Please choose an image smaller than 1 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setValue('avatar', reader.result, { shouldDirty: true });
      }
    };
    reader.readAsDataURL(file);
  };

  if (isLoading) {
    return (
      <div className="bg-white border border-slate-200/70 rounded-2xl p-12 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
      </div>
    );
  }

  const displayName = watchedFullName?.trim() || user?.full_name || 'User';
  const initial = displayName.charAt(0).toUpperCase();
  const roleLabel = formatRoleLabel(watchedRole || user?.role);

  return (
    <form id="profile-form" onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      {/* PROFILE SUMMARY CARD */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col md:flex-row md:items-center justify-between gap-5">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-14 h-14 rounded-full bg-blue-600 text-white font-bold text-xl flex items-center justify-center shrink-0 overflow-hidden border border-blue-100">
            {watchedAvatar ? (
              <img src={watchedAvatar} alt={displayName} className="w-full h-full object-cover" />
            ) : (
              <span>{initial}</span>
            )}
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 truncate">{displayName}</h2>
            <p className="text-xs text-slate-500 truncate">{user?.email || ''}</p>
            <span className="inline-flex items-center mt-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-100/80">
              {roleLabel}
            </span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-4 md:gap-5">
          <div className="w-full sm:w-48 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-800">Profile {completionPct}% complete</span>
              <span className="text-slate-400">{watchedAvatar ? 'Photo added' : 'Add a photo'}</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-600 transition-all duration-300"
                style={{ width: `${completionPct}%` }}
              />
            </div>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handlePhotoSelect}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-blue-600/30 bg-white hover:bg-blue-50/70 text-blue-600 text-xs font-semibold transition-colors cursor-pointer shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload photo</span>
          </button>
        </div>
      </div>

      {/* PERSONAL INFORMATION CARD */}
      <section className="bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="border-b border-slate-100 px-5 sm:px-6 py-4 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Personal Information</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Manage your public profile and personal details. Fields marked <strong className="font-semibold text-slate-700">Locked</strong> are managed by your admin.
            </p>
          </div>
        </div>

        <div className="p-5 sm:p-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Full Name */}
            <div className="space-y-1.5">
              <label htmlFor="profile-full-name" className="block text-xs font-semibold text-slate-800">
                Full Name
              </label>
              <div className="relative">
                <UserIcon className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                <input
                  id="profile-full-name"
                  type="text"
                  autoComplete="name"
                  {...register('full_name')}
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                  placeholder="Rajesh Kumar"
                />
              </div>
              {errors.full_name ? (
                <p className="text-[11px] text-rose-600">{errors.full_name.message}</p>
              ) : (
                <p className="text-[11px] text-slate-400">Shown on your leads, emails and messages.</p>
              )}
            </div>

            {/* Email Address */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <label htmlFor="profile-email" className="block text-xs font-semibold text-slate-800">
                  Email Address
                </label>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-500 border border-slate-200/80">
                  Locked
                </span>
              </div>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                <input
                  id="profile-email"
                  type="email"
                  disabled
                  value={user?.email || ''}
                  className="w-full rounded-xl border border-slate-200/80 bg-slate-100/80 py-2.5 pl-10 pr-3.5 text-sm text-slate-500 cursor-not-allowed outline-none"
                />
              </div>
              <p className="text-[11px] text-slate-400">Email address cannot be changed.</p>
            </div>

            {/* Company Name */}
            <div className="space-y-1.5">
              <label htmlFor="profile-company" className="block text-xs font-semibold text-slate-800">
                Company Name
              </label>
              <div className="relative">
                <Building2 className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                <input
                  id="profile-company"
                  type="text"
                  autoComplete="organization"
                  {...register('company_name')}
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                  placeholder="Opti Matrix"
                />
              </div>
              <p className="text-[11px] text-slate-400">Used in your email signature and reports.</p>
            </div>

            {/* Phone Number */}
            <div className="space-y-1.5">
              <label htmlFor="profile-phone" className="block text-xs font-semibold text-slate-800">
                Phone Number
              </label>
              <div className="relative">
                <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                <input
                  id="profile-phone"
                  type="tel"
                  autoComplete="tel"
                  {...register('mobile_number')}
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                  placeholder="+91 98765 43210"
                />
              </div>
              <p className="text-[11px] text-slate-400">Include the country code, like +91.</p>
            </div>

            {/* Account Role */}
            <div className="space-y-1.5 md:col-span-2">
              <div className="flex items-center gap-2">
                <label htmlFor="profile-role" className="block text-xs font-semibold text-slate-800">
                  Account Role
                </label>
                {!isAdmin && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-500 border border-slate-200/80">
                    Locked
                  </span>
                )}
              </div>
              <div className="relative">
                <ShieldAlert className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                {isAdmin ? (
                  <select
                    id="profile-role"
                    {...register('role')}
                    className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                  >
                    <option value="ADMIN">Administrator</option>
                    <option value="MANAGER">Manager</option>
                    <option value="VIEWER">Viewer</option>
                    <option value="USER">User</option>
                  </select>
                ) : (
                  <input
                    id="profile-role"
                    type="text"
                    disabled
                    value={roleLabel}
                    className="w-full rounded-xl border border-slate-200/80 bg-slate-100/80 py-2.5 pl-10 pr-3.5 text-sm text-slate-500 cursor-not-allowed outline-none font-medium"
                  />
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                {isAdmin
                  ? 'Determines your access level and permissions within the workspace.'
                  : 'Account role is managed by administrators and cannot be changed.'}
              </p>
            </div>
          </div>
        </div>
      </section>
    </form>
  );
}
