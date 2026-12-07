'use client';

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';

export interface CreditSummary {
  availableCredits: number;
  totalAllocatedCredits: number;
  totalCreditsConsumed: number;
  accessMode: 'credits' | 'full_access';
  isUnlimited: boolean;
  isLocked: boolean;
  isLowCredits: boolean;
  trialStatus: string;
  lockReason: string | null;
  isLoading: boolean;
  hasEnoughCredits: (cost: number) => boolean;
  refreshCredits: () => Promise<void>;
}

export function useCredits(): CreditSummary {
  const queryClient = useQueryClient();

  const { data: userProfile, isLoading } = useQuery({
    queryKey: ['userProfile'],
    queryFn: async () => {
      try {
        const res = await api.get('/users/me');
        return res.data;
      } catch {
        return null;
      }
    },
    refetchOnWindowFocus: true,
    refetchInterval: 5_000,
    staleTime: 3_000,
  });

  const accessMode: 'credits' | 'full_access' =
    String(userProfile?.access_mode || 'credits').toLowerCase() === 'full_access'
      ? 'full_access'
      : 'credits';

  const isUnlimited = Boolean(
    userProfile?.is_unlimited_credits ||
      accessMode === 'full_access' ||
      userProfile?.is_platform_admin ||
      userProfile?.is_demo ||
      ['ADMIN', 'SUPER_ADMIN'].includes(String(userProfile?.role || '').toUpperCase())
  );

  const availableCredits = Number(userProfile?.available_credits ?? 0);
  const totalAllocatedCredits = Number(userProfile?.total_allocated_credits ?? 500);
  const totalCreditsConsumed = Number(userProfile?.total_credits_consumed ?? 0);
  const trialStatus = String(userProfile?.trial_status || 'active').toLowerCase();
  const lockReason = userProfile?.lock_reason || null;
  const isLocked =
    !isUnlimited &&
    (Boolean(userProfile?.is_account_locked) ||
      trialStatus === 'locked' ||
      trialStatus === 'trial_expired' ||
      availableCredits <= 0);

  const isLowCredits = !isUnlimited && !isLocked && availableCredits <= 50;

  const hasEnoughCredits = useCallback(
    (cost: number) => {
      if (isUnlimited) return true;
      if (isLocked) return false;
      return availableCredits >= cost;
    },
    [isUnlimited, isLocked, availableCredits]
  );

  const refreshCredits = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['userProfile'] });
    await queryClient.invalidateQueries({ queryKey: ['creditBalance'] });
  }, [queryClient]);

  return {
    availableCredits,
    totalAllocatedCredits,
    totalCreditsConsumed,
    accessMode,
    isUnlimited,
    isLocked,
    isLowCredits,
    trialStatus,
    lockReason,
    isLoading,
    hasEnoughCredits,
    refreshCredits,
  };
}
