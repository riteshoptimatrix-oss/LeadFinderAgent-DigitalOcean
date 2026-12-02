'use client';

import React, { useState, useEffect, useId } from 'react';
import {
  X,
  UserPlus,
  UserCheck,
  Loader2,
  AlertCircle,
  Eye,
  EyeOff,
  Compass,
  Lock,
  Tag,
  Send,
  Key,
  Mail,
  MessageSquare,
} from 'lucide-react';
import api from '@/src/lib/axios';
import { toast } from 'sonner';
import { getErrorMessage } from '@/src/lib/utils';
import {
  AdminUserRecord,
  MODAL_INPUT_CLASS,
  MODAL_LABEL_CLASS,
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
  getUserStatusValue,
} from './userMeta';

interface UserFormState {
  full_name: string;
  email: string;
  password: string;
  mobile_number: string;
  company_name: string;
  country: string;
  state: string;
  role: string;
  account_status: string;
  tenant_id: string;
  auto_leadfinder_access: boolean;
  auto_leadfinder_keyword: string;
  auto_leadfinder_visibility: string;
  easyadserver_access: boolean;
  easyadserver_token: string;
  email_automation_access: boolean;
  whatsapp_automation_access: boolean;
}

const INITIAL_FORM_STATE: UserFormState = {
  full_name: '',
  email: '',
  password: '',
  mobile_number: '',
  company_name: '',
  country: '',
  state: '',
  role: 'USER',
  account_status: 'Enabled',
  tenant_id: '',
  auto_leadfinder_access: false,
  auto_leadfinder_keyword: 'Travel Agency',
  auto_leadfinder_visibility: 'visible',
  easyadserver_access: false,
  easyadserver_token: '',
  email_automation_access: false,
  whatsapp_automation_access: false,
};

function buildInitialFormState(
  mode: 'create' | 'edit',
  user?: AdminUserRecord | null
): UserFormState {
  if (mode === 'edit' && user) {
    const email = user.email || '';
    const isKutch = email.toLowerCase() === 'kutchtourguide@gmail.com';
    return {
      full_name: user.full_name || '',
      email,
      password: '',
      mobile_number: user.mobile_number || '',
      company_name: user.company_name || '',
      country: user.country || '',
      state: user.state || '',
      role: (user.role || 'USER').toUpperCase(),
      account_status: getUserStatusValue(user),
      tenant_id: user.tenant_id || user.workspace_id || '',
      auto_leadfinder_access: Boolean(user.auto_leadfinder_access),
      auto_leadfinder_keyword: isKutch
        ? 'Travel Agency'
        : user.auto_leadfinder_keyword || 'Travel Agency',
      auto_leadfinder_visibility: user.auto_leadfinder_visibility || 'visible',
      easyadserver_access: Boolean(user.easyadserver_access),
      easyadserver_token: user.easyadserver_token || '',
      email_automation_access: Boolean(user.email_automation_access),
      whatsapp_automation_access: Boolean(user.whatsapp_automation_access),
    };
  }
  return INITIAL_FORM_STATE;
}

interface AccessToggleRowProps {
  id: string;
  title: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
  icon: React.ComponentType<{ className?: string }>;
  iconToneClass: string;
  children?: React.ReactNode;
}

function AccessToggleRow({
  id,
  title,
  description,
  checked,
  onToggle,
  icon: Icon,
  iconToneClass,
  children,
}: AccessToggleRowProps) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-slate-50/60 p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-full border flex items-center justify-center shrink-0 ${iconToneClass}`}
          >
            <Icon className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span id={`${id}-label`} className="text-xs font-bold text-slate-900">
                {title}
              </span>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                  checked
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-white text-slate-500 border-slate-200'
                }`}
              >
                {checked ? 'Enabled' : 'Disabled'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{description}</p>
          </div>
        </div>

        <button
          id={id}
          type="button"
          role="switch"
          aria-checked={checked}
          aria-labelledby={`${id}-label`}
          onClick={onToggle}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-500/15 ${
            checked ? 'bg-blue-600' : 'bg-slate-200'
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs ring-0 transition duration-200 ease-in-out ${
              checked ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {children}
    </div>
  );
}

export interface UserFormModalProps {
  mode: 'create' | 'edit';
  user?: AdminUserRecord | null;
  isPlatformScope?: boolean;
  callerRole?: string;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

function UserFormModalContent({
  mode,
  user,
  isPlatformScope = false,
  callerRole = 'ADMIN',
  onClose,
  onSuccess,
}: Omit<UserFormModalProps, 'isOpen'>) {
  const formId = useId();
  const [formData, setFormData] = useState<UserFormState>(() =>
    buildInitialFormState(mode, user)
  );
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isLoading) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isLoading, onClose]);

  const isKutchUser = formData.email.toLowerCase().trim() === 'kutchtourguide@gmail.com';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;

    if (!formData.full_name.trim() || !formData.email.trim()) {
      setError('Full Name and Email Address are required.');
      return;
    }

    if (mode === 'create' && !formData.password.trim()) {
      setError('Full Name, Email, and Password are required.');
      return;
    }

    if (formData.password && formData.password.length < 6) {
      setError(
        mode === 'create'
          ? 'Password must be at least 6 characters.'
          : 'Password must be at least 6 characters if you wish to change it.'
      );
      return;
    }

    setError(null);
    setIsLoading(true);

    try {
      const normalizedStatus = formData.account_status === 'Active' ? 'Enabled' : formData.account_status;
      if (mode === 'create') {
        const createPayload: Record<string, unknown> = {
          ...formData,
          account_status: normalizedStatus,
          is_active: normalizedStatus === 'Enabled',
        };
        if (!isPlatformScope || !formData.tenant_id.trim()) {
          delete createPayload.tenant_id;
        } else {
          createPayload.tenant_id = formData.tenant_id.trim();
        }
        await api.post('/admin/users', createPayload);
        toast.success('User account created successfully!');
      } else {
        const targetId = user?._id || user?.id;
        const payload: Record<string, unknown> = {
          full_name: formData.full_name,
          email: formData.email,
          mobile_number: formData.mobile_number || null,
          company_name: formData.company_name || null,
          country: formData.country || null,
          state: formData.state || null,
          role: formData.role,
          account_status: normalizedStatus,
          is_active: normalizedStatus === 'Enabled',
          auto_leadfinder_access: formData.auto_leadfinder_access,
          auto_leadfinder_keyword: isKutchUser
            ? 'Travel Agency'
            : formData.auto_leadfinder_keyword.trim() || 'Travel Agency',
          auto_leadfinder_visibility: formData.auto_leadfinder_visibility,
          easyadserver_access: formData.easyadserver_access,
          easyadserver_token: formData.easyadserver_token
            ? formData.easyadserver_token.trim()
            : null,
          email_automation_access: formData.email_automation_access,
          whatsapp_automation_access: formData.whatsapp_automation_access,
        };
        if (isPlatformScope && formData.tenant_id.trim()) {
          payload.tenant_id = formData.tenant_id.trim();
        }

        if (formData.password.trim()) {
          payload.password = formData.password.trim();
        }

        await api.put(`/admin/users/${targetId}`, payload);
        toast.success('User details updated successfully!');
      }

      onSuccess();
      onClose();
    } catch (err: unknown) {
      const msg = getErrorMessage(
        err,
        mode === 'create' ? 'Failed to create user.' : 'Failed to update user.'
      );
      setError(msg);
      toast.error(msg);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in"
      onClick={() => {
        if (!isLoading) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${formId}-title`}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl max-w-xl w-full shadow-2xl border border-slate-200/80 flex flex-col max-h-[90vh] overflow-hidden animate-in zoom-in-95 duration-200"
      >
        {/* Modal Header (Matches OptiAITemplateModal & Leads Page) */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
              {mode === 'create' ? (
                <UserPlus className="w-4 h-4" aria-hidden="true" />
              ) : (
                <UserCheck className="w-4 h-4" aria-hidden="true" />
              )}
            </div>
            <div>
              <h2 id={`${formId}-title`} className="text-base font-bold text-slate-900">
                {mode === 'create' ? 'Add New User' : 'Edit User'}
              </h2>
              <p className="text-xs text-slate-500">
                {mode === 'create'
                  ? 'Create a new workspace account and configure access permissions.'
                  : 'Update profile details, role permissions, or reset credentials.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isLoading}
            aria-label="Close modal"
            className="p-1.5 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-5">
          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* Account Identity & Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor={`${formId}-full-name`} className={MODAL_LABEL_CLASS}>
                Full Name <span className="text-rose-500">*</span>
              </label>
              <input
                id={`${formId}-full-name`}
                name="full_name"
                type="text"
                required
                autoFocus
                autoComplete="name"
                value={formData.full_name}
                onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                placeholder="e.g. John Doe"
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div>
              <label htmlFor={`${formId}-email`} className={MODAL_LABEL_CLASS}>
                Email Address <span className="text-rose-500">*</span>
              </label>
              <input
                id={`${formId}-email`}
                name="email"
                type="email"
                required
                autoComplete="email"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                placeholder="john@company.com"
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div>
              <label htmlFor={`${formId}-password`} className={MODAL_LABEL_CLASS}>
                {mode === 'create' ? (
                  <>
                    Password <span className="text-rose-500">*</span>
                  </>
                ) : (
                  <>
                    New Password{' '}
                    <span className="text-slate-400 font-normal lowercase">(optional)</span>
                  </>
                )}
              </label>
              <div className="relative">
                <input
                  id={`${formId}-password`}
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  required={mode === 'create'}
                  minLength={mode === 'create' ? 6 : undefined}
                  autoComplete="new-password"
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  placeholder={
                    mode === 'create' ? 'Min 6 characters' : 'Leave blank to keep current'
                  }
                  className={`${MODAL_INPUT_CLASS} pr-10`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-pressed={showPassword}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor={`${formId}-mobile`} className={MODAL_LABEL_CLASS}>
                Mobile Number
              </label>
              <input
                id={`${formId}-mobile`}
                name="mobile_number"
                type="tel"
                autoComplete="tel"
                value={formData.mobile_number}
                onChange={(e) => setFormData({ ...formData, mobile_number: e.target.value })}
                placeholder="+1 555-0199"
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div>
              <label htmlFor={`${formId}-company`} className={MODAL_LABEL_CLASS}>
                Company Name
              </label>
              <input
                id={`${formId}-company`}
                name="company_name"
                type="text"
                autoComplete="organization"
                value={formData.company_name}
                onChange={(e) => setFormData({ ...formData, company_name: e.target.value })}
                placeholder="Acme Inc."
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div>
              <label htmlFor={`${formId}-role`} className={MODAL_LABEL_CLASS}>
                Role
              </label>
              <select
                id={`${formId}-role`}
                name="role"
                value={formData.role}
                onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                className={`${MODAL_INPUT_CLASS} cursor-pointer`}
              >
                {(isPlatformScope || callerRole.toUpperCase() === 'OWNER' || formData.role === 'OWNER') && (
                  <option value="OWNER">Owner (Workspace Owner)</option>
                )}
                <option value="ADMIN">Admin (Workspace Admin)</option>
                <option value="MANAGER">Manager</option>
                <option value="MEMBER">Member</option>
                {formData.role === 'USER' && <option value="USER">Member (Standard)</option>}
                <option value="VIEWER">Viewer (Read-only)</option>
                {isPlatformScope && <option value="SUPER_ADMIN">Super Admin (Platform)</option>}
              </select>
            </div>

            <div>
              <label htmlFor={`${formId}-country`} className={MODAL_LABEL_CLASS}>
                Country
              </label>
              <input
                id={`${formId}-country`}
                name="country"
                type="text"
                autoComplete="country-name"
                value={formData.country}
                onChange={(e) => setFormData({ ...formData, country: e.target.value })}
                placeholder="e.g. United States"
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div>
              <label htmlFor={`${formId}-state`} className={MODAL_LABEL_CLASS}>
                State / Province
              </label>
              <input
                id={`${formId}-state`}
                name="state"
                type="text"
                value={formData.state}
                onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                placeholder="e.g. California"
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div className={isPlatformScope ? 'sm:col-span-1' : 'sm:col-span-2'}>
              <label htmlFor={`${formId}-status`} className={MODAL_LABEL_CLASS}>
                Account Status
              </label>
              <select
                id={`${formId}-status`}
                name="account_status"
                value={formData.account_status}
                onChange={(e) => setFormData({ ...formData, account_status: e.target.value })}
                className={`${MODAL_INPUT_CLASS} cursor-pointer`}
              >
                <option value="Enabled">Enabled (Permitted to log in)</option>
                <option value="Invited">Invited / Pending (Awaiting activation)</option>
                <option value="Suspended">Suspended (Blocked from login)</option>
              </select>
            </div>

            {isPlatformScope && (
              <div className="sm:col-span-1">
                <label htmlFor={`${formId}-tenant`} className={MODAL_LABEL_CLASS}>
                  Tenant ID{' '}
                  <span className="text-slate-400 font-normal lowercase">(optional)</span>
                </label>
                <input
                  id={`${formId}-tenant`}
                  name="tenant_id"
                  type="text"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={formData.tenant_id}
                  onChange={(e) => setFormData({ ...formData, tenant_id: e.target.value })}
                  placeholder="Blank creates isolated tenant"
                  className={`${MODAL_INPUT_CLASS} font-mono text-xs`}
                />
              </div>
            )}
          </div>

          {/* Module Access Permissions */}
          <div className="pt-4 border-t border-slate-100 space-y-3">
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              Module Permissions
            </div>

            {/* Auto LeadFinder */}
            <AccessToggleRow
              id={`${formId}-auto-leadfinder`}
              title="Auto LeadFinder"
              description="Allow automated lead discovery and sidebar navigation access."
              checked={formData.auto_leadfinder_access}
              onToggle={() =>
                setFormData({
                  ...formData,
                  auto_leadfinder_access: !formData.auto_leadfinder_access,
                })
              }
              icon={Compass}
              iconToneClass="bg-teal-50 text-teal-600 border-teal-200/70"
            >
              {mode === 'edit' && formData.auto_leadfinder_access && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-white rounded-xl border border-slate-200/80">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor={`${formId}-keyword`}
                        className="text-[11px] font-bold text-slate-600 flex items-center gap-1"
                      >
                        <Tag className="w-3 h-3 text-teal-600" aria-hidden="true" />
                        <span>Industry Keyword</span>
                      </label>
                      {isKutchUser ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold">
                          <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                          Fixed
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                          Editable
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id={`${formId}-keyword`}
                        type="text"
                        disabled={isKutchUser}
                        value={isKutchUser ? 'Travel Agency' : formData.auto_leadfinder_keyword}
                        onChange={(e) =>
                          setFormData({ ...formData, auto_leadfinder_keyword: e.target.value })
                        }
                        placeholder="e.g. Travel Agency, Real Estate..."
                        className={MODAL_INPUT_CLASS}
                      />
                      {isKutchUser && (
                        <Lock
                          aria-hidden="true"
                          className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        />
                      )}
                    </div>
                    <p className="text-[10px] text-slate-400">
                      {isKutchUser
                        ? 'Locked to "Travel Agency" for this account.'
                        : 'Custom search niche for this account.'}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-[11px] font-bold text-slate-600 block">
                      Lead Visibility
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setFormData({ ...formData, auto_leadfinder_visibility: 'visible' })
                        }
                        className={`px-2.5 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                          formData.auto_leadfinder_visibility === 'visible'
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                            : 'bg-slate-50/60 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        Visible
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setFormData({ ...formData, auto_leadfinder_visibility: 'hidden' })
                        }
                        className={`px-2.5 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                          formData.auto_leadfinder_visibility === 'hidden'
                            ? 'bg-amber-50 border-amber-300 text-amber-800'
                            : 'bg-slate-50/60 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        Hidden
                      </button>
                    </div>
                    <p className="text-[10px] text-slate-400">
                      {formData.auto_leadfinder_visibility === 'visible'
                        ? "Shows immediately in user's leads table."
                        : 'Requires admin approval before showing.'}
                    </p>
                  </div>
                </div>
              )}
            </AccessToggleRow>

            {/* EasyAdServer */}
            <AccessToggleRow
              id={`${formId}-easyadserver`}
              title="EasyAdServer"
              description="Enable direct lead export to the EasyAdServer API."
              checked={formData.easyadserver_access}
              onToggle={() =>
                setFormData({
                  ...formData,
                  easyadserver_access: !formData.easyadserver_access,
                })
              }
              icon={Send}
              iconToneClass="bg-emerald-50 text-emerald-600 border-emerald-200/70"
            >
              {formData.easyadserver_access && (
                <div className="p-3 bg-white border border-slate-200/80 rounded-xl space-y-1.5">
                  <label
                    htmlFor={`${formId}-eas-token`}
                    className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5"
                  >
                    <Key className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                    <span>EasyAdServer API Token</span>
                  </label>
                  <input
                    id={`${formId}-eas-token`}
                    type="text"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={formData.easyadserver_token}
                    onChange={(e) =>
                      setFormData({ ...formData, easyadserver_token: e.target.value })
                    }
                    placeholder="e.g. eas_9e20435003f9e6e1..."
                    className={`${MODAL_INPUT_CLASS} font-mono text-xs`}
                  />
                  <p className="text-[10px] text-slate-400">
                    Bearer token used to authenticate lead export requests.
                  </p>
                </div>
              )}
            </AccessToggleRow>

            {/* Email AI Agent */}
            <AccessToggleRow
              id={`${formId}-mail-sender`}
              title="Email AI Agent"
              description="Allow access to Email AI Agent outreach and SMTP configuration."
              checked={formData.email_automation_access}
              onToggle={() =>
                setFormData({
                  ...formData,
                  email_automation_access: !formData.email_automation_access,
                })
              }
              icon={Mail}
              iconToneClass="bg-orange-50 text-orange-600 border-orange-200/70"
            />

            {/* WhatsApp Automation */}
            <AccessToggleRow
              id={`${formId}-whatsapp`}
              title="WhatsApp Automation"
              description="Allow access to WhatsApp campaigns and WABA API settings."
              checked={formData.whatsapp_automation_access}
              onToggle={() =>
                setFormData({
                  ...formData,
                  whatsapp_automation_access: !formData.whatsapp_automation_access,
                })
              }
              icon={MessageSquare}
              iconToneClass="bg-blue-50 text-blue-600 border-blue-200/70"
            />
          </div>

          {/* Footer Actions (Matches OptiAITemplateModal & Leads Page) */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isLoading}
              className={SECONDARY_PILL_BUTTON_CLASS}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isLoading}
              className={PRIMARY_PILL_BUTTON_CLASS}
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>{mode === 'create' ? 'Creating User...' : 'Saving Changes...'}</span>
                </>
              ) : mode === 'create' ? (
                <>
                  <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Create User</span>
                </>
              ) : (
                <>
                  <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Save Changes</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function UserFormModal({
  mode,
  user,
  isPlatformScope = false,
  callerRole = 'ADMIN',
  isOpen,
  onClose,
  onSuccess,
}: UserFormModalProps) {
  if (!isOpen || (mode === 'edit' && !user)) return null;

  const instanceKey =
    mode === 'edit' ? `edit-${user?._id || user?.id || user?.email}` : 'create-new';

  return (
    <UserFormModalContent
      key={instanceKey}
      mode={mode}
      user={user}
      isPlatformScope={isPlatformScope}
      callerRole={callerRole}
      onClose={onClose}
      onSuccess={onSuccess}
    />
  );
}
