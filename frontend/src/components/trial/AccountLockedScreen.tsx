'use client';

import React from 'react';
import { Lock, Clock, Mail, Calendar, LogOut, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';

export interface LockedUserInfo {
  email?: string;
  full_name?: string;
  trial_status?: string;
  trial_start_at?: string | null;
  trial_end_at?: string | null;
  lock_reason?: string | null;
  support_whatsapp_number?: string | null;
  available_credits?: number;
  total_allocated_credits?: number;
  total_credits_consumed?: number;
}

interface AccountLockedScreenProps {
  user: LockedUserInfo;
  onLogout: () => void;
}

function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(dt);
}

function WhatsAppIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
      <path d="M13.601 2.326A7.85 7.85 0 0 0 7.994 0C3.627 0 .068 3.558.064 7.926c0 1.399.366 2.76 1.057 3.965L0 16l4.204-1.102a7.9 7.9 0 0 0 3.79.965h.004c4.368 0 7.926-3.558 7.93-7.93A7.9 7.9 0 0 0 13.6 2.326zM7.994 14.521a6.6 6.6 0 0 1-3.356-.92l-.24-.144-2.494.654.666-2.433-.156-.251a6.56 6.56 0 0 1-1.007-3.505c0-3.626 2.957-6.584 6.591-6.584a6.56 6.56 0 0 1 4.66 1.931 6.56 6.56 0 0 1 1.928 4.66c-.004 3.639-2.961 6.592-6.592 6.592m3.615-4.934c-.197-.099-1.17-.578-1.353-.646-.182-.065-.315-.099-.445.099-.133.197-.513.646-.627.775-.114.133-.232.148-.43.05-.197-.1-.836-.308-1.592-.985-.59-.525-.985-1.175-1.103-1.372-.114-.198-.011-.304.088-.403.087-.088.197-.232.296-.346.1-.114.133-.198.198-.33.065-.134.034-.248-.015-.347-.05-.099-.445-1.076-.612-1.47-.16-.389-.323-.335-.445-.34-.114-.007-.247-.007-.38-.007a.73.73 0 0 0-.529.247c-.182.198-.691.677-.691 1.654s.71 1.916.81 2.049c.098.133 1.394 2.132 3.383 2.992.47.205.84.326 1.129.418.475.152.904.129 1.246.08.38-.058 1.171-.48 1.338-.943.164-.464.164-.86.114-.943-.049-.084-.182-.133-.38-.232" />
    </svg>
  );
}

export default function AccountLockedScreen({ user, onLogout }: AccountLockedScreenProps) {
  const isCreditsExhausted =
    user?.lock_reason === 'Your free trial credits have been exhausted!' ||
    (user?.trial_status === 'locked' && typeof user?.available_credits === 'number' && user.available_credits <= 0);
  const isAdminLocked = user?.trial_status === 'locked' && !isCreditsExhausted;
  const statusLabel = isCreditsExhausted
    ? 'Locked — Credits Exhausted'
    : isAdminLocked
      ? 'Locked'
      : 'Trial Expired';
  const heading = isCreditsExhausted
    ? 'Your free trial credits have been exhausted!'
    : isAdminLocked
      ? 'Your Account Is Locked'
      : 'Your Free Trial Has Expired!';
  const description = isCreditsExhausted
    ? 'Your available credits have been used. Please contact your administrator to request additional credits and restore access to your account.'
    : isAdminLocked
      ? 'Your account access has been restricted by an administrator. Please connect with our team to restore access.'
      : 'Your 7-day free trial has ended. To continue using the platform and access all features, please connect with our team.';

  const sanitizedWhatsApp = String(user?.support_whatsapp_number || '').replace(/[^\d]/g, '');

  const handleWhatsAppClick = () => {
    if (!sanitizedWhatsApp) {
      toast.error('Support WhatsApp number is not configured yet. Please contact your administrator.');
      return;
    }

    const emailText = user?.email || 'N/A';
    const nameText = user?.full_name || user?.email || 'N/A';
    const message = `Hello Team, my free trial has expired. I would like to continue using the platform. Please help me activate/unlock my account.\n\nRegistered Email: ${emailText} Account Name: ${nameText}`;
    const url = `https://wa.me/${sanitizedWhatsApp}?text=${encodeURIComponent(message)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="min-h-screen w-full bg-gradient-to-br from-slate-50 via-blue-50/40 to-slate-100 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-lg bg-white border border-slate-200/80 rounded-3xl shadow-[0_20px_60px_rgba(15,23,42,0.08)] overflow-hidden">
        {/* Top Accent Banner */}
        <div className="bg-gradient-to-r from-rose-600 via-rose-500 to-amber-500 px-6 py-7 text-center text-white relative">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-white/15 backdrop-blur-sm border border-white/25 flex items-center justify-center mb-4 shadow-inner">
            {isAdminLocked ? (
              <ShieldAlert className="w-8 h-8 text-white" />
            ) : (
              <Lock className="w-8 h-8 text-white" />
            )}
          </div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight">{heading}</h1>
          <p className="text-xs sm:text-sm text-rose-50/95 mt-2 max-w-md mx-auto leading-relaxed">
            {description}
          </p>
        </div>

        {/* Account Details Body */}
        <div className="p-6 sm:p-7 space-y-5">
          <div className="bg-slate-50/80 border border-slate-200/70 rounded-2xl p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-500">
                <Mail className="w-3.5 h-3.5 text-slate-400" />
                Account Email
              </span>
              <span className="text-xs sm:text-sm font-semibold text-slate-900 truncate max-w-[230px]">
                {user?.email || '—'}
              </span>
            </div>

            <div className="border-t border-slate-200/60" />

            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-500">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                Trial Start Date
              </span>
              <span className="text-xs sm:text-sm font-medium text-slate-700 tabular-nums">
                {formatDateTime(user?.trial_start_at)}
              </span>
            </div>

            <div className="border-t border-slate-200/60" />

            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-500">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                Trial Expiration Date
              </span>
              <span className="text-xs sm:text-sm font-medium text-slate-700 tabular-nums">
                {formatDateTime(user?.trial_end_at)}
              </span>
            </div>

            <div className="border-t border-slate-200/60" />

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-500">Current Account Status</span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200/80">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                {statusLabel}
              </span>
            </div>
          </div>

          {user?.lock_reason && isAdminLocked && (
            <div className="rounded-xl bg-amber-50/70 border border-amber-200/80 px-4 py-3 text-xs text-amber-800">
              <span className="font-semibold">Note: </span>
              {user.lock_reason}
            </div>
          )}

          <p className="text-[11px] text-center text-slate-500">
            All of your existing leads, search history, and account data remain safely preserved.
          </p>

          {/* Actions */}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleWhatsAppClick}
              className="w-full h-12 rounded-full bg-[#25D366] hover:bg-[#1ebe5d] text-white font-semibold text-sm shadow-sm shadow-emerald-600/20 flex items-center justify-center gap-2.5 transition-all cursor-pointer active:scale-[0.99]"
            >
              <WhatsAppIcon className="w-5 h-5" />
              Contact Us on WhatsApp
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="w-full h-10 rounded-full bg-slate-100 hover:bg-slate-200/80 text-slate-700 font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
