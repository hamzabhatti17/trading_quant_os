import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, post, patch } from '../lib/api';

export interface AIInsight {
  id: string;
  strategy_id: string;
  category: 'session' | 'pair' | 'r_factor' | 'exit_pattern' | 'skip_pattern' | 'timing' | 'general';
  severity: 'positive' | 'neutral' | 'warning' | 'critical';
  title: string;
  detail: string;
  data_points: number;
  action_recommended: string | null;
  is_dismissed: boolean;
  dismissed_at: string | null;
  generated_at: string;
}

export function useStrategyInsights(strategyId: string, includeDismissed = false) {
  return useQuery<AIInsight[], ApiError>({
    queryKey: ['strategies', strategyId, 'insights', { includeDismissed }],
    queryFn: () =>
      get<AIInsight[]>(`/ai/strategies/${strategyId}/insights`, {
        include_dismissed: includeDismissed ? 'true' : 'false',
      }),
    enabled: !!strategyId,
  });
}

export function useGenerateInsights(strategyId: string) {
  const queryClient = useQueryClient();
  return useMutation<{ message: string; strategyId: string; period_days: number }, ApiError, { days?: number }>({
    mutationFn: ({ days = 30 } = {}) =>
      post<{ message: string; strategyId: string; period_days: number }>(
        `/ai/strategies/${strategyId}/insights/generate`,
        { days }
      ),
    onSuccess: () => {
      // Invalidate after a short delay to allow the worker to complete
      setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ['strategies', strategyId, 'insights'] });
      }, 3000);
    },
  });
}

export function useDismissInsight() {
  const queryClient = useQueryClient();
  return useMutation<AIInsight, ApiError, { insightId: string; strategyId: string }>({
    mutationFn: ({ insightId }) =>
      patch<AIInsight>(`/ai/insights/${insightId}/dismiss`, {}),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ['strategies', variables.strategyId, 'insights'],
      });
    },
  });
}

export function useDismissAllInsights(strategyId: string) {
  const queryClient = useQueryClient();
  return useMutation<{ message: string }, ApiError, void>({
    mutationFn: () =>
      patch<{ message: string }>(`/ai/strategies/${strategyId}/insights/dismiss-all`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['strategies', strategyId, 'insights'] });
    },
  });
}

// Counts unread (non-dismissed) insights by severity across all strategies
export function useAllStrategiesInsightsSummary(strategyIds: string[]) {
  return useQuery<{ critical: number; warning: number; total: number; criticalStrategyIds: string[] }, ApiError>({
    queryKey: ['insights-summary', strategyIds],
    queryFn: async () => {
      if (strategyIds.length === 0) {
        return { critical: 0, warning: 0, total: 0, criticalStrategyIds: [] };
      }

      const results = await Promise.allSettled(
        strategyIds.map((id) =>
          get<AIInsight[]>(`/ai/strategies/${id}/insights`, { include_dismissed: 'false' })
        )
      );

      let critical = 0;
      let warning = 0;
      let total = 0;
      const criticalStrategyIds: string[] = [];

      results.forEach((result, idx) => {
        if (result.status === 'fulfilled') {
          const insights = result.value;
          const criticalCount = insights.filter((i) => i.severity === 'critical').length;
          const warningCount = insights.filter((i) => i.severity === 'warning').length;
          critical += criticalCount;
          warning += warningCount;
          total += insights.length;
          if (criticalCount > 0) {
            criticalStrategyIds.push(strategyIds[idx]!);
          }
        }
      });

      return { critical, warning, total, criticalStrategyIds };
    },
    enabled: strategyIds.length > 0,
    staleTime: 5 * 60 * 1000, // 5 minutes
  });
}
