import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { ApiError, get, patch } from '../lib/api';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface AIInsight {
  id: string;
  strategy_id: string;
  category: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  data_points: number;
  action_recommended?: string | null;
  is_dismissed: boolean;
  dismissed_at?: string | null;
  generated_at: string;
}

// ─── Hooks ───────────────────────────────────────────────────────────────────

export function useStrategyInsights(strategyId: string) {
  return useQuery<AIInsight[], ApiError>({
    queryKey: ['strategy-insights', strategyId],
    queryFn: () =>
      get<AIInsight[]>(`/ai/strategies/${strategyId}/insights`),
    enabled: !!strategyId,
    staleTime: 5 * 60 * 1000,
  });
}

export function useDismissInsight() {
  const queryClient = useQueryClient();
  return useMutation<AIInsight, ApiError, { insightId: string; strategyId: string }>({
    mutationFn: ({ insightId }) =>
      patch<AIInsight>(`/ai/insights/${insightId}/dismiss`, {}),
    onSuccess: (_, { strategyId }) => {
      queryClient.invalidateQueries({ queryKey: ['strategy-insights', strategyId] });
    },
  });
}
