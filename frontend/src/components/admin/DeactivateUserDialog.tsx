'use client';

import React, { useEffect, useId } from 'react';
import { Loader2, UserX, X } from 'lucide-react';
import {
  AdminUserRecord,
  SECONDARY_PILL_BUTTON_CLASS,
} from './userMeta';

interface DeactivateUserDialogProps {
  user: AdminUserRecord | null;
  isLoading: boolean;
  onClose: () => void;
  onConfirm: (user: AdminUserRecord) => void;
}

export default function DeactivateUserDialog({
  user,
  isLoading,
  onClose,
  onConfirm,
}: DeactivateUserDialogProps) {
  const titleId = useId();

  useEffect(() => {
    if (!user) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isLoading) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [user, isLoading, onClose]);

  if (!user) return null;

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
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl border border-slate-200/80 shadow-2xl max-w-md w-full p-6 space-y-5 animate-in zoom-in-95 duration-200"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-rose-50 border border-rose-200/80 flex items-center justify-center text-rose-600 shrink-0">
              <UserX className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 id={titleId} className="text-base font-bold text-slate-900">
                Suspend User Account?
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Suspending blocks login immediately and ends active sessions.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isLoading}
            onClick={onClose}
            aria-label="Close confirmation dialog"
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3.5 rounded-2xl bg-rose-50/70 border border-rose-200/70 text-xs text-rose-900 leading-relaxed">
          Suspending{' '}
          <strong className="font-bold">{user.full_name || user.email}</strong> (
          <span className="font-mono">{user.email}</span>) sets their administrative account status
          to <strong>Suspended</strong> and prevents sign-in until re-enabled.
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            autoFocus
            disabled={isLoading}
            onClick={onClose}
            className={SECONDARY_PILL_BUTTON_CLASS}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isLoading}
            onClick={() => onConfirm(user)}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-sm transition-all cursor-pointer disabled:opacity-50 active:scale-[0.98]"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Suspending...</span>
              </>
            ) : (
              <>
                <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Suspend User</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
