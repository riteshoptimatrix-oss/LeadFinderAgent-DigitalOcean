'use client';

import React from 'react';
import { Coins, Infinity as InfinityIcon, AlertTriangle } from 'lucide-react';
import { useCredits } from '@/src/hooks/useCredits';

interface CreditCostPreviewProps {
  cost: number;
  unitLabel?: string;
  quantity?: number;
  quantityLabel?: string;
  compact?: boolean;
  isFeatureInactive?: boolean;
  className?: string;
}

export default function CreditCostPreview({
  cost,
  unitLabel = 'Credit Cost',
  quantity,
  quantityLabel,
  compact = false,
  isFeatureInactive = false,
  className = '',
}: CreditCostPreviewProps) {
  const { availableCredits, isUnlimited, hasEnoughCredits, isLoading } = useCredits();
  const sufficient = !isFeatureInactive && hasEnoughCredits(cost);

  if (isLoading) {
    return null;
  }

  if (isFeatureInactive) {
    return (
      <div
        className={`rounded-2xl border border-amber-200 bg-amber-50/80 p-3.5 flex items-center gap-2.5 text-xs text-amber-800 ${className}`}
      >
        <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
        <span>
          <strong>Feature Unavailable:</strong> This feature has been temporarily disabled by your administrator.
        </span>
      </div>
    );
  }

  if (compact) {
    return (
      <div
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-medium ${
          isUnlimited
            ? 'bg-emerald-50/70 border-emerald-200/80 text-emerald-700'
            : !sufficient
              ? 'bg-rose-50 border-rose-200 text-rose-700'
              : 'bg-slate-50 border-slate-200/80 text-slate-700'
        } ${className}`}
      >
        {isUnlimited ? (
          <>
            <InfinityIcon className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>Unlimited Credits</span>
          </>
        ) : (
          <>
            <Coins className={`w-3.5 h-3.5 shrink-0 ${!sufficient ? 'text-rose-600' : 'text-blue-600'}`} />
            <span>
              Cost: <strong>{cost}</strong> {cost === 1 ? 'Credit' : 'Credits'}
            </span>
            <span className="text-slate-300">|</span>
            <span>
              Available: <strong>{availableCredits}</strong>
            </span>
          </>
        )}
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl border p-3.5 transition-colors ${
        isUnlimited
          ? 'bg-emerald-50/60 border-emerald-200/80'
          : !sufficient
            ? 'bg-rose-50/80 border-rose-200'
            : 'bg-slate-50/80 border-slate-200/80'
      } ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center border ${
              isUnlimited
                ? 'bg-emerald-100/80 border-emerald-200 text-emerald-700'
                : !sufficient
                  ? 'bg-rose-100 border-rose-200 text-rose-700'
                  : 'bg-blue-50 border-blue-200 text-blue-600'
            }`}
          >
            {isUnlimited ? <InfinityIcon className="w-4 h-4" /> : <Coins className="w-4 h-4" />}
          </div>
          <div>
            <div className="text-xs font-bold text-slate-900">
              {isUnlimited ? 'Full Access — Unlimited Credits' : `${unitLabel}: ${cost} ${cost === 1 ? 'Credit' : 'Credits'}`}
            </div>
            <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-0.5">
              {typeof quantity === 'number' && quantityLabel && (
                <span>
                  {quantityLabel}: <strong className="text-slate-700">{quantity}</strong>
                </span>
              )}
              {!isUnlimited && (
                <>
                  <span>
                    Available Credits: <strong className={!sufficient ? 'text-rose-700' : 'text-slate-800'}>{availableCredits}</strong>
                  </span>
                  {sufficient && (
                    <span>
                      Remaining After: <strong className="text-slate-800">{Math.max(0, availableCredits - cost)}</strong>
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {!isUnlimited && !sufficient && (
        <div className="mt-2.5 pt-2.5 border-t border-rose-200/70 flex items-start gap-2 text-xs text-rose-700">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <span>
            Insufficient credits. This operation requires <strong>{cost}</strong> credits, but you only have{' '}
            <strong>{availableCredits}</strong> remaining. Contact your administrator to add credits.
          </span>
        </div>
      )}
    </div>
  );
}
