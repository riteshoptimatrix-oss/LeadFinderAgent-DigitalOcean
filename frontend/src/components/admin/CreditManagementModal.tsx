'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Coins,
  Infinity as InfinityIcon,
  Plus,
  Edit3,
  History,
  BarChart3,
  Loader2,
  X,
  CheckCircle2,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import api from '@/src/lib/axios';
import { getErrorMessage } from '@/src/lib/utils';
import { formatWorkspaceDateTime } from '@/src/lib/dateUtils';
import {
  AdminUserRecord,
  MODAL_INPUT_CLASS,
  MODAL_LABEL_CLASS,
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
  getTrialStatusMeta,
} from './userMeta';

interface CreditTransaction {
  _id: string;
  feature_name: string;
  feature_label?: string;
  transaction_type: string;
  credits_used: number;
  previous_balance: number;
  new_balance: number;
  created_at: string;
  status: string;
  metadata?: Record<string, any>;
}

interface FeatureBreakdownItem {
  feature_name: string;
  feature_label: string;
  credits_consumed: number;
  operations_count: number;
}

interface CreditManagementModalProps {
  user: AdminUserRecord | null;
  onClose: () => void;
  onUpdated: () => void;
}

export default function CreditManagementModal({
  user,
  onClose,
  onUpdated,
}: CreditManagementModalProps) {
  const [activeTab, setActiveTab] = useState<'credits' | 'full_access' | 'history'>('credits');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [summaryUser, setSummaryUser] = useState<AdminUserRecord | null>(user);
  const [transactions, setTransactions] = useState<CreditTransaction[]>([]);
  const [featureBreakdown, setFeatureBreakdown] = useState<FeatureBreakdownItem[]>([]);

  // Option 1: Add / Set Credits
  const [addAmount, setAddAmount] = useState<string>('500');
  const [addReason, setAddReason] = useState<string>('');
  const [restoreAccess, setRestoreAccess] = useState<boolean>(true);

  const [setExactBalance, setSetExactBalance] = useState<string>('');
  const [setReason, setSetReason] = useState<string>('');

  // Option 2: Full Access
  const [fallbackCredits, setFallbackCredits] = useState<string>('');
  const [accessModeReason, setAccessModeReason] = useState<string>('');

  const targetId = user?.id || user?._id || '';

  const fetchCreditDetails = useCallback(async () => {
    if (!targetId) return;
    setLoading(true);
    try {
      const res = await api.get(`/admin/users/${targetId}/credits`, {
        params: { limit: 40 },
      });
      const data = res.data || {};
      if (data.user) {
        setSummaryUser(data.user);
        setSetExactBalance(String(data.user.available_credits ?? 0));
        setFallbackCredits(String(data.user.available_credits ?? 0));
      }
      setTransactions(data.transactions || []);
      setFeatureBreakdown(data.feature_breakdown || []);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load user credit details.'));
    } finally {
      setLoading(false);
    }
  }, [targetId]);

  useEffect(() => {
    if (user) {
      setSummaryUser(user);
      setActiveTab('credits');
      setAddAmount('500');
      setAddReason('');
      setSetReason('');
      setAccessModeReason('');
      setRestoreAccess(true);
      setSetExactBalance(String(user.available_credits ?? 0));
      setFallbackCredits(String(user.available_credits ?? 0));
      fetchCreditDetails();
    }
  }, [user, fetchCreditDetails]);

  if (!user) return null;

  const current = summaryUser || user;
  const isFullAccess =
    Boolean(current.is_unlimited_credits) ||
    String(current.access_mode || 'credits').toLowerCase() === 'full_access';
  const avail = Number(current.available_credits ?? 0);
  const alloc = Number(current.total_allocated_credits ?? 0);
  const consumed = Number(current.total_credits_consumed ?? 0);
  const trialMeta = getTrialStatusMeta(current.trial_status);

  const handleAddCredits = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseInt(addAmount, 10);
    if (Number.isNaN(amt) || amt <= 0) {
      toast.error('Enter a positive credit amount.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post(`/admin/users/${targetId}/credits/add`, {
        amount: amt,
        reason: addReason.trim() || undefined,
        restore_access: restoreAccess,
      });
      toast.success(res.data?.message || `Added ${amt} credits.`);
      await fetchCreditDetails();
      onUpdated();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to add credits.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    const bal = parseInt(setExactBalance, 10);
    if (Number.isNaN(bal) || bal < 0) {
      toast.error('Balance must be 0 or greater.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.put(`/admin/users/${targetId}/credits/set`, {
        available_credits: bal,
        reason: setReason.trim() || undefined,
        restore_access: restoreAccess,
      });
      toast.success(res.data?.message || `Balance updated to ${bal} credits.`);
      await fetchCreditDetails();
      onUpdated();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update balance.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleAccessMode = async (newMode: 'credits' | 'full_access') => {
    setSubmitting(true);
    try {
      const payload: Record<string, any> = {
        access_mode: newMode,
        reason: accessModeReason.trim() || undefined,
      };
      if (newMode === 'credits' && fallbackCredits.trim() !== '') {
        const fb = parseInt(fallbackCredits, 10);
        if (Number.isNaN(fb) || fb < 0) {
          toast.error('Fallback credit balance must be 0 or greater.');
          setSubmitting(false);
          return;
        }
        payload.fallback_credits = fb;
      }
      const res = await api.put(`/admin/users/${targetId}/access-mode`, payload);
      toast.success(res.data?.message || 'Access mode updated.');
      await fetchCreditDetails();
      onUpdated();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update access mode.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="credit-management-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200/80 text-blue-600 flex items-center justify-center">
              <Coins className="w-5 h-5" />
            </div>
            <div>
              <h2 id="credit-management-modal-title" className="text-sm font-bold text-slate-900">
                Credit &amp; Access Management
              </h2>
              <p className="text-xs text-slate-500">
                {current.full_name ? `${current.full_name} · ` : ''}
                {current.email}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Top Summary Strip */}
        <div className="px-6 py-3.5 bg-slate-50/80 border-b border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
          <div className="bg-white rounded-xl border border-slate-200/70 px-3 py-2">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Access Mode</span>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs font-bold">
              {isFullAccess ? (
                <span className="text-emerald-700 inline-flex items-center gap-1">
                  <InfinityIcon className="w-3.5 h-3.5" /> Full Access
                </span>
              ) : (
                <span className="text-blue-700 inline-flex items-center gap-1">
                  <Coins className="w-3.5 h-3.5" /> Credits
                </span>
              )}
            </div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200/70 px-3 py-2">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Available</span>
            <p className="text-sm font-bold text-slate-900 tabular-nums mt-0.5">
              {isFullAccess ? 'Unlimited' : avail.toLocaleString()}
            </p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200/70 px-3 py-2">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total Allocated</span>
            <p className="text-sm font-bold text-slate-700 tabular-nums mt-0.5">{alloc.toLocaleString()}</p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200/70 px-3 py-2">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Account Status</span>
            <span
              className={`mt-0.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${trialMeta.badgeClass}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${trialMeta.dotClass}`} />
              {trialMeta.label}
            </span>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-6 pt-3 border-b border-slate-100 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('credits')}
            className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
              activeTab === 'credits'
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Coins className="w-3.5 h-3.5" />
            Option 1: Credits
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('full_access')}
            className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
              activeTab === 'full_access'
                ? 'border-emerald-600 text-emerald-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <InfinityIcon className="w-3.5 h-3.5" />
            Option 2: Full Access
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
              activeTab === 'history'
                ? 'border-slate-800 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Usage &amp; History ({consumed.toLocaleString()} used)
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {loading ? (
            <div className="py-12 flex items-center justify-center text-slate-400 text-xs gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading credit details...
            </div>
          ) : activeTab === 'credits' ? (
            <div className="space-y-5">
              {/* Add Credits Form */}
              <form onSubmit={handleAddCredits} className="rounded-2xl border border-slate-200/80 p-4 space-y-3.5 bg-slate-50/40">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5 text-blue-600" />
                    Add Credits
                  </h3>
                  <div className="flex items-center gap-1.5">
                    {[100, 250, 500, 1000].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAddAmount(String(preset))}
                        className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-white border border-slate-200 text-slate-600 hover:border-blue-300 hover:text-blue-700 cursor-pointer"
                      >
                        +{preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={MODAL_LABEL_CLASS}>Credits to Add</label>
                    <input
                      type="number"
                      min={1}
                      value={addAmount}
                      onChange={(e) => setAddAmount(e.target.value)}
                      className={MODAL_INPUT_CLASS}
                      placeholder="e.g., 500"
                    />
                  </div>
                  <div>
                    <label className={MODAL_LABEL_CLASS}>Admin Note (Optional)</label>
                    <input
                      type="text"
                      value={addReason}
                      onChange={(e) => setAddReason(e.target.value)}
                      className={MODAL_INPUT_CLASS}
                      placeholder="e.g., Top-up package"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={restoreAccess}
                      onChange={(e) => setRestoreAccess(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>Restore access automatically if account is locked</span>
                  </label>
                  <button type="submit" disabled={submitting} className={PRIMARY_PILL_BUTTON_CLASS}>
                    {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>Add Credits</span>
                  </button>
                </div>
              </form>

              {/* Set Exact Balance Form */}
              <form onSubmit={handleSetBalance} className="rounded-2xl border border-slate-200/80 p-4 space-y-3.5">
                <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Edit3 className="w-3.5 h-3.5 text-slate-600" />
                  Edit / Set Exact Available Balance
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={MODAL_LABEL_CLASS}>New Available Credits</label>
                    <input
                      type="number"
                      min={0}
                      value={setExactBalance}
                      onChange={(e) => setSetExactBalance(e.target.value)}
                      className={MODAL_INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className={MODAL_LABEL_CLASS}>Reason (Optional)</label>
                    <input
                      type="text"
                      value={setReason}
                      onChange={(e) => setSetReason(e.target.value)}
                      className={MODAL_INPUT_CLASS}
                      placeholder="e.g., Manual balance correction"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button type="submit" disabled={submitting} className={SECONDARY_PILL_BUTTON_CLASS}>
                    Set Exact Balance
                  </button>
                </div>
              </form>
            </div>
          ) : activeTab === 'full_access' ? (
            <div className="space-y-4">
              <div
                className={`rounded-2xl border p-4 ${
                  isFullAccess
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : 'bg-slate-50/80 border-slate-200/80'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                      isFullAccess
                        ? 'bg-emerald-100 border-emerald-200 text-emerald-700'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    {isFullAccess ? <CheckCircle2 className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-slate-900">
                      {isFullAccess ? 'Full Access Is Currently Enabled' : 'Enable Full Access (Unlimited Credits)'}
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Full Access grants unlimited usage across all credit-consuming features without deductions or
                      credit-exhaustion locking. The user&apos;s navbar will display &ldquo;Unlimited Credits&rdquo;.
                    </p>
                  </div>
                </div>
              </div>

              {isFullAccess && (
                <div>
                  <label className={MODAL_LABEL_CLASS}>Credit Balance When Returning to Credit Mode</label>
                  <input
                    type="number"
                    min={0}
                    value={fallbackCredits}
                    onChange={(e) => setFallbackCredits(e.target.value)}
                    className={MODAL_INPUT_CLASS}
                    placeholder="e.g., 500"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    If set to 0, the user will be locked until credits are added.
                  </p>
                </div>
              )}

              <div>
                <label className={MODAL_LABEL_CLASS}>Admin Notes / Reason (Optional)</label>
                <input
                  type="text"
                  value={accessModeReason}
                  onChange={(e) => setAccessModeReason(e.target.value)}
                  className={MODAL_INPUT_CLASS}
                  placeholder={isFullAccess ? 'e.g., Downgrading to credit plan' : 'e.g., Enterprise unlimited plan'}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                {isFullAccess ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleToggleAccessMode('credits')}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Disable Full Access (Return to Credits)</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleToggleAccessMode('full_access')}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <InfinityIcon className="w-3.5 h-3.5" />
                    )}
                    <span>Enable Full Access</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Feature Breakdown */}
              <div>
                <h3 className="text-xs font-bold text-slate-900 mb-2.5 flex items-center gap-1.5">
                  <BarChart3 className="w-3.5 h-3.5 text-blue-600" />
                  Consumption by Feature
                </h3>
                {featureBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-400 bg-slate-50 rounded-xl p-3 border border-slate-200/70">
                    No feature credit consumption recorded yet.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {featureBreakdown.map((item) => (
                      <div
                        key={item.feature_name}
                        className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-3.5 py-2.5 flex items-center justify-between"
                      >
                        <div>
                          <div className="text-xs font-semibold text-slate-800">{item.feature_label}</div>
                          <div className="text-[11px] text-slate-500">{item.operations_count} operation(s)</div>
                        </div>
                        <span className="text-xs font-bold text-slate-900 tabular-nums">
                          {item.credits_consumed} cr
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Transaction History */}
              <div>
                <h3 className="text-xs font-bold text-slate-900 mb-2.5 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-slate-600" />
                  Recent Credit Transactions
                </h3>
                {transactions.length === 0 ? (
                  <p className="text-xs text-slate-400 bg-slate-50 rounded-xl p-3 border border-slate-200/70">
                    No credit transactions recorded yet.
                  </p>
                ) : (
                  <div className="border border-slate-200/80 rounded-xl overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[10px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-200/80">
                        <tr>
                          <th className="px-3 py-2">Feature / Action</th>
                          <th className="px-3 py-2 text-right">Delta</th>
                          <th className="px-3 py-2 text-right">Balance</th>
                          <th className="px-3 py-2 text-right">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {transactions.map((tx) => {
                          const isCreditAdd =
                            tx.transaction_type === 'credit_added' || tx.transaction_type === 'credit_refunded';
                          return (
                            <tr key={tx._id} className="hover:bg-slate-50/60">
                              <td className="px-3 py-2">
                                <div className="font-semibold text-slate-800">
                                  {tx.feature_label || tx.feature_name}
                                </div>
                                <div className="text-[10px] text-slate-400 capitalize">
                                  {tx.transaction_type.replace('_', ' ')} · {tx.status}
                                </div>
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-bold tabular-nums ${
                                  isCreditAdd ? 'text-emerald-600' : 'text-rose-600'
                                }`}
                              >
                                {isCreditAdd ? `+${tx.credits_used}` : `-${tx.credits_used}`}
                              </td>
                              <td className="px-3 py-2 text-right text-slate-600 tabular-nums">
                                {tx.previous_balance} → <strong>{tx.new_balance}</strong>
                              </td>
                              <td className="px-3 py-2 text-right text-[11px] text-slate-500 whitespace-nowrap">
                                {formatWorkspaceDateTime(tx.created_at)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 bg-slate-50/70 border-t border-slate-100 flex justify-end shrink-0">
          <button type="button" onClick={onClose} className={SECONDARY_PILL_BUTTON_CLASS}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
