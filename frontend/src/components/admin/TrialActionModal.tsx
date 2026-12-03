'use client';

import React, { useState, useEffect } from 'react';
import { Unlock, Lock, Loader2, X } from 'lucide-react';
import {
  AdminUserRecord,
  MODAL_INPUT_CLASS,
  MODAL_LABEL_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
  getTrialStatusMeta,
} from './userMeta';

interface TrialActionModalProps {
  user: AdminUserRecord | null;
  mode: 'unlock' | 'lock' | null;
  isSubmitting: boolean;
  onClose: () => void;
  onConfirm: (user: AdminUserRecord, mode: 'unlock' | 'lock', reason: string) => void;
}

export default function TrialActionModal({
  user,
  mode,
  isSubmitting,
  onClose,
  onConfirm,
}: TrialActionModalProps) {
  const [reason, setReason] = useState('');

  useEffect(() => {
    setReason('');
  }, [user, mode]);

  if (!user || !mode) return null;

  const isUnlock = mode === 'unlock';
  const currentMeta = getTrialStatusMeta(user.trial_status);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="trial-action-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center border ${
                isUnlock
                  ? 'bg-emerald-50 text-emerald-600 border-emerald-200'
                  : 'bg-rose-50 text-rose-600 border-rose-200'
              }`}
            >
              {isUnlock ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
            </div>
            <div>
              <h2 id="trial-action-modal-title" className="text-sm font-bold text-slate-900">
                {isUnlock ? 'Unlock User Account' : 'Lock User Account'}
              </h2>
              <p className="text-[11px] text-slate-500">
                {user.email}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-3.5 text-xs space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Current Access Status</span>
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${currentMeta.badgeClass}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${currentMeta.dotClass}`} />
                {currentMeta.label}
              </span>
            </div>
            <p className="text-slate-600 pt-1">
              {isUnlock
                ? 'Unlocking this account will immediately restore full access to all platform features while preserving all existing user data.'
                : 'Locking this account will immediately restrict access to all protected platform features until an administrator unlocks it.'}
            </p>
          </div>

          <div>
            <label htmlFor="trial-action-reason" className={MODAL_LABEL_CLASS}>
              Admin Notes / Reason (Optional)
            </label>
            <textarea
              id="trial-action-reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                isUnlock
                  ? 'e.g., Payment verified / Subscription activated'
                  : 'e.g., Manual security lock or non-payment'
              }
              className={`${MODAL_INPUT_CLASS} resize-none`}
            />
          </div>
        </div>

        <div className="px-5 py-3.5 bg-slate-50/70 border-t border-slate-100 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className={SECONDARY_PILL_BUTTON_CLASS}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => onConfirm(user, mode, reason)}
            className={`inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-xs font-semibold text-white shadow-sm transition-all cursor-pointer disabled:opacity-50 ${
              isUnlock
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-rose-600 hover:bg-rose-700'
            }`}
          >
            {isSubmitting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : isUnlock ? (
              <Unlock className="w-3.5 h-3.5" />
            ) : (
              <Lock className="w-3.5 h-3.5" />
            )}
            <span>{isUnlock ? 'Confirm Unlock' : 'Confirm Lock'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
