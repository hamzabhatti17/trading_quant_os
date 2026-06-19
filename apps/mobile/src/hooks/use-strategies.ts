import { Strategy, StrategyHealthMetrics, PaginatedResponse } from '@quant-os/shared-types';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';

import { ApiError, get, post } from '../lib/api';

export function useStrategies() {
  return useQuery<PaginatedResponse<Strategy>, ApiError>({
    queryKey: ['strategies'],
    queryFn: () => get<PaginatedResponse<Strategy>>('/strategies', { limit: '50' }),
    refetchInterval: 60_000,
  });
}

export function useStrategy(id: string) {
  return useQuery<Strategy, ApiError>({
    queryKey: ['strategies', id],
    queryFn: () => get<Strategy>(`/strategies/${id}`),
    enabled: !!id,
  });
}

export function useStrategyHealth(id: string) {
  return useQuery<StrategyHealthMetrics | null, ApiError>({
    queryKey: ['strategies', id, 'health'],
    queryFn: () => get<StrategyHealthMetrics | null>(`/strategies/${id}/health`),
    enabled: !!id,
  });
}

export interface StrategyDraft {
  id: string;
  name: string;
  hypothesis: string;
  expected_rr: number;
  reasoning: string;
  pair_recommendation: string[] | null;
  session_recommendation: string[] | null;
  rules_json_draft: any;
  confidence?: number;
  is_approved: boolean;
  is_rejected: boolean;
  generated_at: string;
}

export interface FineTuneStats {
  total_eligible_signals: number;
  signals_by_quality: {
    excellent: number;
    good: number;
    poor: number;
  };
  ready_for_fine_tuning: boolean;
  estimated_training_cost_usd: number;
  recommendations: string[];
}

export function useStrategyDrafts() {
  return useQuery<StrategyDraft[], ApiError>({
    queryKey: ['strategy-drafts'],
    queryFn: () => get<StrategyDraft[]>('/ai/strategy-drafts'),
  });
}

export function useApproveDraft() {
  const queryClient = useQueryClient();
  return useMutation<{ strategy_id: string }, ApiError, string>({
    mutationFn: (id) => post<{ strategy_id: string }>(`/ai/strategy-drafts/${id}/approve`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['strategy-drafts'] });
      queryClient.invalidateQueries({ queryKey: ['strategies'] });
    },
  });
}

export function useRejectDraft() {
  const queryClient = useQueryClient();
  return useMutation<{ success: boolean }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => post<{ success: boolean }>(`/ai/strategy-drafts/${id}/reject`, { reason }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['strategy-drafts'] });
    },
  });
}

export function useFineTuneStats() {
  return useQuery<FineTuneStats, ApiError>({
    queryKey: ['fine-tune-stats'],
    queryFn: () => get<FineTuneStats>('/ai/fine-tune/stats'),
  });
}

export interface AIConfig {
  provider: string;
  ai_enabled: boolean;
}

export function useAIConfig() {
  return useQuery<AIConfig, ApiError>({
    queryKey: ['ai-config'],
    queryFn: () => get<AIConfig>('/ai/config'),
  });
}

export interface AIInsight {
  id: string;
  strategy_id: string;
  category: string;
  severity: 'low' | 'medium' | 'high';
  title: string;
  detail: string;
  data_points: number;
  action_recommended: string | null;
  is_dismissed: boolean;
  generated_at: string;
}

export function useStrategyInsights(strategyId: string) {
  return useQuery<AIInsight[], ApiError>({
    queryKey: ['strategies', strategyId, 'insights'],
    queryFn: () => get<AIInsight[]>(`/ai/strategies/${strategyId}/insights`),
    enabled: !!strategyId,
  });
}


