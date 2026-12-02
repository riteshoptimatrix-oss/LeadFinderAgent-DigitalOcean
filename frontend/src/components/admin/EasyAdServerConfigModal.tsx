'use client';

import React, { useState, useEffect, useId } from 'react';
import {
  X,
  Send,
  Key,
  Eye,
  EyeOff,
  Loader2,
  Sparkles,
  CheckCircle2,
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
  getUserId,
  getUserRoleMeta,
} from './userMeta';

interface EasyAdServerConfigModalProps {
  user: AdminUserRecord | null;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

function EasyAdServerConfigContent({
  user,
  onClose,
  onSuccess,
}: {
  user: AdminUserRecord;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const modalId = useId();
  const [access, setAccess] = useState(() => Boolean(user.easyadserver_access));
  const [token, setToken] = useState(() => user.easyadserver_token || '');
  const [showToken, setShowToken] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isSaving, onClose]);

  const userId = getUserId(user);
  const roleMeta = getUserRoleMeta(user.role);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    if (access && !token.trim()) {
      toast.error('Please enter an API Token to enable EasyAdServer for this user.');
      return;
    }

    setIsSaving(true);
    try {
      const res = await api.patch(`/admin/users/${userId}/toggle-easyadserver`, {
        easyadserver_access: access,
        easyadserver_token: token.trim(),
      });

      toast.success(
        res.data?.message || `EasyAdServer settings updated for ${user.email}`
      );
      onSuccess();
      onClose();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to update EasyAdServer settings'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in"
      onClick={() => {
        if (!isSaving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${modalId}-title`}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl border border-slate-200/80 shadow-2xl max-w-lg w-full p-6 space-y-5 animate-in zoom-in-95 duration-200"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200/80 flex items-center justify-center shrink-0">
              <Send className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 id={`${modalId}-title`} className="text-base font-bold text-slate-900">
                EasyAdServer Integration
              </h2>
              <p className="text-xs text-slate-500">
                Configure API credentials and lead export access for this user.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Close modal"
            className="p-1.5 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* User Card */}
        <div className="p-3.5 rounded-2xl bg-slate-50/70 border border-slate-200/70 flex items-center justify-between gap-3 text-xs">
          <div className="min-w-0">
            <span className="font-bold text-slate-900 block text-sm truncate">
              {user.full_name || 'Unnamed User'}
            </span>
            <span className="text-slate-500 truncate block">{user.email}</span>
          </div>
          <span
            className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 ${roleMeta.badgeClass}`}
          >
            {roleMeta.label}
          </span>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          {/* Enable / Disable Toggle */}
          <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-slate-50/60 border border-slate-200/80">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-full bg-emerald-50 border border-emerald-200/70 text-emerald-600 flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <span id={`${modalId}-toggle-label`} className="text-xs font-bold text-slate-900 block">
                  EasyAdServer Access
                </span>
                <span className="text-[11px] text-slate-500 block">
                  Shows the &ldquo;Send to EasyAdServer&rdquo; action in this user&apos;s Leads workspace.
                </span>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={access}
              aria-labelledby={`${modalId}-toggle-label`}
              onClick={() => setAccess((prev) => !prev)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-500/15 ${
                access ? 'bg-blue-600' : 'bg-slate-200'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs ring-0 transition duration-200 ease-in-out ${
                  access ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* API Token Input */}
          <div>
            <label
              htmlFor={`${modalId}-token`}
              className={`${MODAL_LABEL_CLASS} flex items-center gap-1.5`}
            >
              <Key className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              <span>
                EasyAdServer API Bearer Token{' '}
                {access && <span className="text-rose-500">*</span>}
              </span>
            </label>
            <div className="relative">
              <input
                id={`${modalId}-token`}
                type={showToken ? 'text' : 'password'}
                autoFocus
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="eas_9e20435003f9e6e1..."
                className={`${MODAL_INPUT_CLASS} font-mono text-xs pr-10`}
              />
              <button
                type="button"
                onClick={() => setShowToken((prev) => !prev)}
                aria-pressed={showToken}
                aria-label={showToken ? 'Hide token' : 'Show token'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                {showToken ? (
                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Eye className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>
            <p className="text-[11px] text-slate-500 mt-1.5">
              Leads exported by this user will authenticate using this Bearer token on the backend.
            </p>
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className={SECONDARY_PILL_BUTTON_CLASS}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className={PRIMARY_PILL_BUTTON_CLASS}
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Save Configuration</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function EasyAdServerConfigModal({
  user,
  isOpen,
  onClose,
  onSuccess,
}: EasyAdServerConfigModalProps) {
  if (!isOpen || !user) return null;

  return (
    <EasyAdServerConfigContent
      key={getUserId(user) || user.email}
      user={user}
      onClose={onClose}
      onSuccess={onSuccess}
    />
  );
}
