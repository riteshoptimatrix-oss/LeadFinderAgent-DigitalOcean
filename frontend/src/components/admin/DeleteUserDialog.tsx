'use client';

import React, { useState, useEffect, useId } from 'react';
import { AlertTriangle, Trash2, Loader2, X } from 'lucide-react';
import api from '@/src/lib/axios';
import { toast } from 'sonner';
import { getErrorMessage } from '@/src/lib/utils';
import {
  AdminUserRecord,
  SECONDARY_PILL_BUTTON_CLASS,
  getUserId,
} from './userMeta';

interface DeleteUserDialogProps {
  user: AdminUserRecord | null;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export default function DeleteUserDialog({
  user,
  isOpen,
  onClose,
  onSuccess,
}: DeleteUserDialogProps) {
  const titleId = useId();
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDeleting) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isOpen, isDeleting, onClose]);

  if (!isOpen || !user) return null;

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await api.delete(`/admin/users/${getUserId(user)}`);
      toast.success(`User ${user.email} deleted successfully.`);
      onSuccess();
      onClose();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to delete user.');
      toast.error(msg);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in"
      onClick={() => {
        if (!isDeleting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl border border-slate-200/80 shadow-2xl w-full max-w-md p-6 space-y-5 animate-in zoom-in-95 duration-200"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-rose-50 border border-rose-200/80 flex items-center justify-center text-rose-600 shrink-0">
              <AlertTriangle className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 id={titleId} className="font-bold text-slate-900 text-base">
                Delete User Account?
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                This action is permanent and cannot be undone.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            aria-label="Close confirmation dialog"
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3.5 rounded-2xl bg-rose-50/70 border border-rose-200/70 text-xs text-rose-900 leading-relaxed space-y-1">
          <p>
            You are about to permanently remove{' '}
            <strong className="font-bold">{user.full_name || user.email}</strong> (
            <span className="font-mono">{user.email}</span>).
          </p>
          <p className="text-rose-700">
            All associated leads, search history, AI analyses, and campaign records will also be
            deleted.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            autoFocus
            onClick={onClose}
            disabled={isDeleting}
            className={SECONDARY_PILL_BUTTON_CLASS}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleDelete}
            disabled={isDeleting}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-sm transition-all disabled:opacity-50 cursor-pointer active:scale-[0.98]"
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Deleting User...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Delete User</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
