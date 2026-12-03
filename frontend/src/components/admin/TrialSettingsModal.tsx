'use client';

import React, { useEffect, useState } from 'react';
import { Loader2, Save, Settings, X, MessageSquare, Clock } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/src/lib/axios';
import { getErrorMessage } from '@/src/lib/utils';
import {
  MODAL_INPUT_CLASS,
  MODAL_LABEL_CLASS,
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
} from './userMeta';

interface TrialSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function TrialSettingsModal({ isOpen, onClose }: TrialSettingsModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [trialEnabled, setTrialEnabled] = useState(true);
  const [trialDays, setTrialDays] = useState(7);
  const [whatsappNumber, setWhatsappNumber] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    api
      .get('/admin/users/trial-settings')
      .then((res) => {
        const d = res.data || {};
        setTrialEnabled(d.trial_enabled !== false);
        setTrialDays(Number(d.trial_duration_days || 7));
        setWhatsappNumber(String(d.company_whatsapp_number || ''));
      })
      .catch((err) => {
        toast.error(getErrorMessage(err, 'Failed to load trial settings.'));
      })
      .finally(() => setLoading(false));
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.put('/admin/users/trial-settings', {
        trial_enabled: trialEnabled,
        trial_duration_days: Math.max(1, Math.min(365, Number(trialDays) || 7)),
        company_whatsapp_number: whatsappNumber.trim(),
      });
      toast.success('Trial & WhatsApp settings updated.');
      onClose();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update trial settings.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="trial-settings-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 border border-blue-200 flex items-center justify-center">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h2 id="trial-settings-modal-title" className="text-sm font-bold text-slate-900">
                Free Trial &amp; Support Settings
              </h2>
              <p className="text-[11px] text-slate-500">
                Configure new-user trial duration and WhatsApp unlock contact.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading ? (
          <div className="p-10 flex items-center justify-center text-slate-400">
            <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
          </div>
        ) : (
          <form onSubmit={handleSave}>
            <div className="p-5 space-y-4">
              <div className="flex items-center justify-between rounded-xl bg-slate-50 border border-slate-200/70 p-3.5">
                <div>
                  <span className="text-xs font-semibold text-slate-800 block">
                    Enable Free Trial for New Users
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Automatically assign trial access on registration.
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={trialEnabled}
                  onClick={() => setTrialEnabled((v) => !v)}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    trialEnabled ? 'bg-blue-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition ${
                      trialEnabled ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div>
                <label htmlFor="trial-duration-days" className={MODAL_LABEL_CLASS}>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" /> Free Trial Duration (Days)
                  </span>
                </label>
                <input
                  id="trial-duration-days"
                  type="number"
                  min={1}
                  max={365}
                  value={trialDays}
                  onChange={(e) => setTrialDays(Number(e.target.value))}
                  className={MODAL_INPUT_CLASS}
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Default is 7 days (168 hours). Changing this only affects newly registered users.
                </p>
              </div>

              <div>
                <label htmlFor="company-whatsapp-number" className={MODAL_LABEL_CLASS}>
                  <span className="inline-flex items-center gap-1">
                    <MessageSquare className="w-3 h-3" /> Company WhatsApp Number
                  </span>
                </label>
                <input
                  id="company-whatsapp-number"
                  type="text"
                  value={whatsappNumber}
                  onChange={(e) => setWhatsappNumber(e.target.value)}
                  placeholder="e.g., 919876543210 (include country code)"
                  className={MODAL_INPUT_CLASS}
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Used by the &ldquo;Contact Us on WhatsApp&rdquo; button on the Account Locked screen.
                </p>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50/70 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className={SECONDARY_PILL_BUTTON_CLASS}
              >
                Cancel
              </button>
              <button type="submit" disabled={saving} className={PRIMARY_PILL_BUTTON_CLASS}>
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>Save Settings</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
