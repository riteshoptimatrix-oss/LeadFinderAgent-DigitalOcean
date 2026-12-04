'use client';

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';

export interface CreditPricingRuleItem {
  id?: string;
  feature_key: string;
  feature_name: string;
  feature_description: string;
  credit_unit: string;
  credit_cost: number;
  status: 'active' | 'inactive';
  is_active?: boolean;
  is_system_feature?: boolean;
  version?: number;
  created_at?: string | null;
  updated_at?: string | null;
  updated_by_email?: string | null;
}

interface CreditPricingResponse {
  rules: CreditPricingRuleItem[];
  pricing_by_key: Record<string, CreditPricingRuleItem>;
  last_updated: string | null;
}

export const DEFAULT_PRICING_FALLBACK: Record<string, { cost: number; unit: string; label: string }> = {
  lead_search: { cost: 1, unit: 'Per Lead', label: 'Generate 1 Lead' },
  email_send: { cost: 1, unit: 'Per Email', label: 'Send 1 Email' },
  ai_content_generation: { cost: 5, unit: 'Per Generation', label: 'AI Content Generator – 1 Chat' },
  email_ai_template: { cost: 5, unit: 'Per Generation', label: 'Email AI – 1 Template Generation' },
  auto_leadfinder: { cost: 10, unit: 'Per Execution', label: 'Scheduled Auto LeadFinder – 1 Execution' },
};

export function useCreditPricing() {
  const queryClient = useQueryClient();

  const { data, isLoading, refetch } = useQuery<CreditPricingResponse | null>({
    queryKey: ['creditPricing'],
    queryFn: async () => {
      try {
        const res = await api.get('/credits/pricing');
        return res.data;
      } catch {
        return null;
      }
    },
    staleTime: 5_000,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });

  const pricingByKey = data?.pricing_by_key ?? {};

  const getRule = useCallback(
    (featureKey: string): CreditPricingRuleItem | null => {
      return pricingByKey[featureKey] ?? null;
    },
    [pricingByKey]
  );

  const getUnitCost = useCallback(
    (featureKey: string): number => {
      const rule = pricingByKey[featureKey];
      if (rule && typeof rule.credit_cost === 'number' && rule.credit_cost > 0) {
        return rule.credit_cost;
      }
      return DEFAULT_PRICING_FALLBACK[featureKey]?.cost ?? 1;
    },
    [pricingByKey]
  );

  const isFeatureActive = useCallback(
    (featureKey: string): boolean => {
      const rule = pricingByKey[featureKey];
      if (!rule) return true;
      return String(rule.status || '').toLowerCase() === 'active';
    },
    [pricingByKey]
  );

  const refreshPricing = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['creditPricing'] });
    await queryClient.invalidateQueries({ queryKey: ['adminCreditRules'] });
  }, [queryClient]);

  return {
    rules: data?.rules ?? [],
    pricingByKey,
    lastUpdated: data?.last_updated ?? null,
    isLoading,
    getRule,
    getUnitCost,
    isFeatureActive,
    refreshPricing,
    refetch,
  };
}
