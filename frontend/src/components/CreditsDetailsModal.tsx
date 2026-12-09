'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Coins,
  History,
  Infinity as InfinityIcon,
  Loader2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import api from '@/src/lib/axios';
import { formatWorkspaceDateTime } from '@/src/lib/dateUtils';
import { cn, getErrorMessage } from '@/src/lib/utils';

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
  metadata?: Record<string, unknown>;
}

interface CreditsDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  availableCredits: number;
  totalAllocatedCredits: number;
  totalCreditsConsumed: number;
  isUnlimited: boolean;
  userEmail?: string;
  userName?: string;
  supportWhatsAppNumber?: string | null;
}

function WhatsAppIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
      <path d="M13.601 2.326A7.85 7.85 0 0 0 7.994 0C3.627 0 .068 3.558.064 7.926c0 1.399.366 2.76 1.057 3.965L0 16l4.204-1.102a7.9 7.9 0 0 0 3.79.965h.004c4.368 0 7.926-3.558 7.93-7.93A7.9 7.9 0 0 0 13.6 2.326zM7.994 14.521a6.6 6.6 0 0 1-3.356-.92l-.24-.144-2.494.654.666-2.433-.156-.251a6.56 6.56 0 0 1-1.007-3.505c0-3.626 2.957-6.584 6.591-6.584a6.56 6.56 0 0 1 4.66 1.931 6.56 6.56 0 0 1 1.928 4.66c-.004 3.639-2.961 6.592-6.592 6.592m3.615-4.934c-.197-.099-1.17-.578-1.353-.646-.182-.065-.315-.099-.445.099-.133.197-.513.646-.627.775-.114.133-.232.148-.43.05-.197-.1-.836-.308-1.592-.985-.59-.525-.985-1.175-1.103-1.372-.114-.198-.011-.304.088-.403.087-.088.197-.232.296-.346.1-.114.133-.198.198-.33.065-.134.034-.248-.015-.347-.05-.099-.445-1.076-.612-1.47-.16-.389-.323-.335-.445-.34-.114-.007-.247-.007-.38-.007a.73.73 0 0 0-.529.247c-.182.198-.691.677-.691 1.654s.71 1.916.81 2.049c.098.133 1.394 2.132 3.383 2.992.47.205.84.326 1.129.418.475.152.904.129 1.246.08.38-.058 1.171-.48 1.338-.943.164-.464.164-.86.114-.943-.049-.084-.182-.133-.38-.232" />
    </svg>
  );
}

function isCreditPositive(tx: CreditTransaction): boolean {
  if (tx.transaction_type === 'credit_added' || tx.transaction_type === 'credit_refunded') {
    return true;
  }
  if (tx.transaction_type === 'credit_adjusted') {
    return Number(tx.new_balance ?? 0) >= Number(tx.previous_balance ?? 0);
  }
  return false;
}

const PAGE_SIZE = 100;

export default function CreditsDetailsModal({
  isOpen,
  onClose,
  availableCredits,
  totalAllocatedCredits,
  totalCreditsConsumed,
  isUnlimited,
  userEmail,
  userName,
  supportWhatsAppNumber,
}: CreditsDetailsModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);

  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [transactions, setTransactions] = useState<CreditTransaction[]>([]);
  const [totalTransactions, setTotalTransactions] = useState(0);
  const [filter, setFilter] = useState<'all' | 'added' | 'used'>('all');

  const [liveAvailable, setLiveAvailable] = useState(availableCredits);
  const [liveAllocated, setLiveAllocated] = useState(totalAllocatedCredits);
  const [liveConsumed, setLiveConsumed] = useState(totalCreditsConsumed);
  const [liveUnlimited, setLiveUnlimited] = useState(isUnlimited);
  const [liveWhatsApp, setLiveWhatsApp] = useState(supportWhatsAppNumber || '');

  useEffect(() => {
    setLiveAvailable(availableCredits);
    setLiveAllocated(totalAllocatedCredits);
    setLiveConsumed(totalCreditsConsumed);
    setLiveUnlimited(isUnlimited);
  }, [availableCredits, totalAllocatedCredits, totalCreditsConsumed, isUnlimited]);

  useEffect(() => {
    if (supportWhatsAppNumber) {
      setLiveWhatsApp(supportWhatsAppNumber);
    }
  }, [supportWhatsAppNumber]);

  const fetchHistory = useCallback(
    async (skip = 0, append = false) => {
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      try {
        const res = await api.get('/credits/history', {
          params: { limit: PAGE_SIZE, skip },
        });
        const data = res.data || {};
        if (typeof data.available_credits === 'number') {
          setLiveAvailable(data.available_credits);
        }
        if (typeof data.total_allocated_credits === 'number') {
          setLiveAllocated(data.total_allocated_credits);
        }
        if (typeof data.total_credits_consumed === 'number') {
          setLiveConsumed(data.total_credits_consumed);
        }
        if (typeof data.is_unlimited_credits === 'boolean') {
          setLiveUnlimited(data.is_unlimited_credits);
        }
        if (typeof data.support_whatsapp_number === 'string' && data.support_whatsapp_number.trim()) {
          setLiveWhatsApp(data.support_whatsapp_number.trim());
        }
        const incoming: CreditTransaction[] = Array.isArray(data.transactions) ? data.transactions : [];
        setTransactions((prev) => (append ? [...prev, ...incoming] : incoming));
        setTotalTransactions(Number(data.total_transactions ?? incoming.length));
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to load credit history.'));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    []
  );

  // Sync open/close with native <dialog>.showModal()
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
      setFilter('all');
      fetchHistory(0, false);
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen, fetchHistory]);

  // Fallback light-dismiss for browsers without native `closedby` support
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    const handlePointerDown = (e: PointerEvent) => {
      pressedOutsideRef.current = isOutside(e);
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (pressedOutsideRef.current && isOutside(e)) {
        dialog.close();
      }
      pressedOutsideRef.current = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const filteredTransactions = useMemo(() => {
    if (filter === 'added') {
      return transactions.filter((tx) => isCreditPositive(tx));
    }
    if (filter === 'used') {
      return transactions.filter((tx) => !isCreditPositive(tx));
    }
    return transactions;
  }, [transactions, filter]);

  const sanitizedWhatsApp = String(liveWhatsApp || supportWhatsAppNumber || '').replace(/[^\d]/g, '');

  const handleSendMessage = () => {
    if (!sanitizedWhatsApp) {
      toast.error('Support contact number is not configured yet. Please contact your administrator.');
      return;
    }

    const emailText = userEmail || 'N/A';
    const nameText = userName || userEmail || 'N/A';
    const balanceText = liveUnlimited ? 'Unlimited' : String(liveAvailable);
    const message = `Hello Team, I would like to request more credits for my account.\n\nAccount Name: ${nameText}\nRegistered Email: ${emailText}\nCurrent Available Credits: ${balanceText}`;
    const url = `https://wa.me/${sanitizedWhatsApp}?text=${encodeURIComponent(message)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, unknown>)}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-[calc(100%-2rem)] max-w-2xl max-h-[88vh] rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl overflow-hidden open:flex open:flex-col"
    >
      {/* Header */}
      <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between shrink-0 bg-white">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200/80 text-blue-600 flex items-center justify-center shrink-0">
            <Coins className="w-5 h-5" />
          </div>
          <div>
            <h1 id={titleId} className="text-sm sm:text-base font-bold text-slate-900">
              Credits &amp; Usage History
            </h1>
            <p className="text-xs text-slate-500 truncate max-w-[260px] sm:max-w-md">
              {userName ? `${userName} · ` : ''}
              {userEmail || 'Your account credit balance and transaction log'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="Close credits details"
          className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Total Available Credits Summary Strip */}
      <div className="px-6 py-4 bg-slate-50/80 border-b border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-3 shrink-0">
        <div className="bg-white rounded-xl border border-blue-200/70 px-4 py-3 shadow-2xs">
          <span className="text-[10px] font-bold text-blue-600 uppercase tracking-wider block">
            Total Available Credits
          </span>
          <div className="mt-1 flex items-center gap-2 text-lg font-extrabold text-slate-900 tabular-nums">
            {liveUnlimited ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700">
                <InfinityIcon className="w-5 h-5" /> Unlimited
              </span>
            ) : (
              <span>{liveAvailable.toLocaleString()}</span>
            )}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/70 px-4 py-3">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
            Total Allocated
          </span>
          <div className="mt-1 text-lg font-bold text-slate-800 tabular-nums">
            {liveUnlimited ? '—' : liveAllocated.toLocaleString()}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/70 px-4 py-3">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
            Total Used
          </span>
          <div className="mt-1 text-lg font-bold text-slate-800 tabular-nums">
            {liveConsumed.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Credit History Body */}
      <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <History className="w-3.5 h-3.5 text-slate-600" />
            Credit History
            {totalTransactions > 0 && (
              <span className="text-[11px] font-medium text-slate-400">
                ({totalTransactions})
              </span>
            )}
          </h2>

          <div className="inline-flex items-center rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'added', label: 'Added' },
                { id: 'used', label: 'Used' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={cn(
                  'px-2.5 py-1 rounded-md transition-colors cursor-pointer',
                  filter === tab.id
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-400">
            <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
            <span className="text-xs">Loading credit history...</span>
          </div>
        ) : filteredTransactions.length === 0 ? (
          <div className="py-10 text-center bg-slate-50/70 rounded-xl border border-slate-200/70">
            <p className="text-xs text-slate-500 font-medium">
              {transactions.length === 0
                ? 'No credit transactions recorded yet.'
                : 'No matching transactions for this filter.'}
            </p>
          </div>
        ) : (
          <div className="border border-slate-200/80 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-200/80">
                  <tr>
                    <th className="px-3.5 py-2.5">Activity</th>
                    <th className="px-3.5 py-2.5 text-right">Credits</th>
                    <th className="px-3.5 py-2.5 text-right">Balance</th>
                    <th className="px-3.5 py-2.5 text-right">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTransactions.map((tx) => {
                    const positive = isCreditPositive(tx);
                    const reason =
                      typeof tx.metadata?.reason === 'string' && tx.metadata.reason.trim()
                        ? tx.metadata.reason.trim()
                        : null;
                    return (
                      <tr key={tx._id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-3.5 py-2.5">
                          <div className="flex items-start gap-2">
                            <span
                              className={cn(
                                'mt-0.5 w-5 h-5 rounded-md flex items-center justify-center shrink-0',
                                positive
                                  ? 'bg-emerald-50 text-emerald-600'
                                  : 'bg-rose-50 text-rose-600'
                              )}
                            >
                              {positive ? (
                                <ArrowDownLeft className="w-3 h-3" />
                              ) : (
                                <ArrowUpRight className="w-3 h-3" />
                              )}
                            </span>
                            <div>
                              <div className="font-semibold text-slate-800">
                                {tx.feature_label || tx.feature_name}
                              </div>
                              <div className="text-[10px] text-slate-400 capitalize">
                                {tx.transaction_type.replace(/_/g, ' ')}
                                {reason ? ` · ${reason}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td
                          className={cn(
                            'px-3.5 py-2.5 text-right font-bold tabular-nums whitespace-nowrap',
                            positive ? 'text-emerald-600' : 'text-rose-600'
                          )}
                        >
                          {positive ? `+${tx.credits_used}` : `-${tx.credits_used}`}
                        </td>
                        <td className="px-3.5 py-2.5 text-right text-slate-600 tabular-nums whitespace-nowrap">
                          {tx.previous_balance} → <strong className="text-slate-900">{tx.new_balance}</strong>
                        </td>
                        <td className="px-3.5 py-2.5 text-right text-[11px] text-slate-500 whitespace-nowrap">
                          {formatWorkspaceDateTime(tx.created_at)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && transactions.length < totalTransactions && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => fetchHistory(transactions.length, true)}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
            >
              {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>
                Load More ({transactions.length} of {totalTransactions})
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Bottom Section: Want More Credits? (hidden for Unlimited / Full Access users) */}
      {!liveUnlimited && (
        <div className="px-6 py-4 bg-slate-50/90 border-t border-slate-200/80 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <div className="text-center sm:text-left">
            <p className="text-sm font-bold text-slate-900">Want More Credits?</p>
            <p className="text-xs text-slate-500">
              Connect with our team to add more credits to your account.
            </p>
          </div>
          <button
            type="button"
            onClick={handleSendMessage}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs font-semibold shadow-sm shadow-emerald-600/20 transition-all cursor-pointer active:scale-[0.98] shrink-0"
          >
            <WhatsAppIcon className="w-4 h-4" />
            <span>Send Us Message</span>
          </button>
        </div>
      )}
    </dialog>
  );
}
