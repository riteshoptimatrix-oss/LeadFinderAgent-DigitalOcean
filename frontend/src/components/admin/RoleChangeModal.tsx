'use client';

import React, { useEffect, useId, useState } from 'react';
import { Loader2, Shield, X, AlertCircle } from 'lucide-react';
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
  getUserRoleKey,
} from './userMeta';

interface RoleChangeModalProps {
  user: AdminUserRecord | null;
  isPlatformScope?: boolean;
  callerRole?: string;
  onClose: () => void;
  onSuccess: () => void;
}

const ROLE_DESCRIPTIONS: Record<string, string> = {
  OWNER: 'Full workspace ownership, role management, billing & security control.',
  ADMIN: 'Manage workspace members, permissions, integrations, and activity logs.',
  MANAGER: 'Manage campaigns, pipeline operations, and assigned team leads.',
  MEMBER: 'Standard workspace user with access to enabled modules.',
  USER: 'Standard workspace member with access to enabled modules.',
  VIEWER: 'Read-only access to workspace dashboards and leads.',
  SUPER_ADMIN: 'Internal platform operator across all workspaces.',
};

function RoleChangeModalContent({
  user,
  isPlatformScope = false,
  callerRole = 'ADMIN',
  onClose,
  onSuccess,
}: RoleChangeModalProps) {
  const modalId = useId();
  const initialRole = getUserRoleKey(user) === 'USER' ? 'USER' : getUserRoleKey(user);
  const [selectedRole, setSelectedRole] = useState(initialRole);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isSaving, onClose]);

  if (!user) return null;

  const currentRole = getUserRoleKey(user);
  const canGrantOwner = isPlatformScope || callerRole.toUpperCase() === 'OWNER';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    const targetId = getUserId(user);
    if (!targetId) return;

    setError(null);
    setIsSaving(true);
    try {
      await api.patch(`/admin/users/${targetId}/role`, { role: selectedRole });
      toast.success(`Role updated for ${user.full_name || user.email}.`);
      onSuccess();
      onClose();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to update user role.');
      setError(msg);
      toast.error(msg);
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
        className="bg-white rounded-3xl border border-slate-200/80 shadow-2xl max-w-md w-full p-6 space-y-5 animate-in zoom-in-95 duration-200"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-blue-50 border border-blue-100/80 flex items-center justify-center text-blue-600 shrink-0">
              <Shield className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 id={`${modalId}-title`} className="text-base font-bold text-slate-900">
                Change Member Role
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 truncate max-w-[260px]">
                {user.full_name || user.email}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            aria-label="Close role dialog"
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label htmlFor={`${modalId}-role-select`} className={MODAL_LABEL_CLASS}>
              Workspace Role
            </label>
            <select
              id={`${modalId}-role-select`}
              value={selectedRole}
              onChange={(e) => setSelectedRole(e.target.value)}
              className={`${MODAL_INPUT_CLASS} cursor-pointer`}
            >
              {(canGrantOwner || currentRole === 'OWNER') && (
                <option value="OWNER">Owner</option>
              )}
              <option value="ADMIN">Admin</option>
              <option value="MANAGER">Manager</option>
              <option value="MEMBER">Member</option>
              {currentRole === 'USER' && <option value="USER">Member (Standard)</option>}
              <option value="VIEWER">Viewer (Read-only)</option>
              {isPlatformScope && <option value="SUPER_ADMIN">Super Admin (Platform)</option>}
            </select>
            <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
              {ROLE_DESCRIPTIONS[selectedRole] || ROLE_DESCRIPTIONS.MEMBER}
            </p>
          </div>

          {currentRole === 'OWNER' && selectedRole !== 'OWNER' && (
            <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-200/80 text-xs text-amber-900">
              Demoting an <strong>Owner</strong> requires at least one other enabled Owner in this
              workspace.
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className={SECONDARY_PILL_BUTTON_CLASS}
            >
              Cancel
            </button>
            <button type="submit" disabled={isSaving} className={PRIMARY_PILL_BUTTON_CLASS}>
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Updating...</span>
                </>
              ) : (
                <span>Update Role</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function RoleChangeModal(props: RoleChangeModalProps) {
  if (!props.user) return null;
  const uid = getUserId(props.user);
  return <RoleChangeModalContent key={`role-${uid}`} {...props} />;
}
