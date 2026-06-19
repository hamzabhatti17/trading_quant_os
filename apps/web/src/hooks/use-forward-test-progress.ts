import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError, get } from '../lib/api';
import { useStrategyHealth } from './use-strategies';
import { Strategy } from '@quant-os/shared-types';

export const MIN_FORWARD_DAYS = 30;
export const MIN_FORWARD_SIGNALS = 20;
export const MAX_WR_DEVIATION = 0.15;

export interface ForwardTestProgress {
  days_elapsed: number;
  paper_signal_count: number;
  live_wr: number;
  backtest_wr: number;
  deviation: number;
  is_ready: boolean;
  criteria: {
    days_met: boolean;
    signals_met: boolean;
    deviation_met: boolean;
  };
  has_insufficient_data: boolean;
}

interface StatsResponse {
  summary?: {
    total_count?: number;
    win_rate?: number;
    profit_factor?: number;
    r_capture_rate?: number;
    avg_actual_rr?: number;
    avg_planned_rr?: number;
  };
}

function computeDaysElapsed(createdAt: string): number {
  try {
    const created = new Date(createdAt);
    if (Number.isNaN(created.getTime())) return 0;
    return Math.max(0, (Date.now() - created.getTime()) / 86_400_000);
  } catch {
    return 0;
  }
}

export function useForwardTestProgress(strategy: Strategy | null | undefined) {
  const strategyId = strategy?.id;
  const createdAt = strategy?.created_at;

  const { data: stats, isLoading: isStatsLoading, error: statsError } = useQuery<
    StatsResponse,
    ApiError
  >({
    queryKey: ['signals', 'stats', { strategy_id: strategyId, type: 'paper' }],
    queryFn: () => {
      if (!strategyId) {
        throw new Error('useForwardTestProgress: strategyId is required');
      }
      return get<StatsResponse>('/signals/stats', {
        strategy_id: strategyId,
        type: 'paper',
      });
    },
    enabled: !!strategyId,
  });

  const { data: health, isLoading: isHealthLoading } = useStrategyHealth(strategyId ?? '');

  const progress = useMemo<ForwardTestProgress>(() => {
    const paper_signal_count = stats?.summary?.total_count ?? 0;
    const live_wr = stats?.summary?.win_rate ?? 0;
    const backtest_wr = health?.backtest_wr ?? 0;
    const deviation = Math.abs(live_wr - backtest_wr);
    const days_elapsed = createdAt ? computeDaysElapsed(createdAt) : 0;

    const days_met = days_elapsed >= MIN_FORWARD_DAYS;
    const signals_met = paper_signal_count >= MIN_FORWARD_SIGNALS;
    const deviation_met = deviation <= MAX_WR_DEVIATION;
    const is_ready = days_met && signals_met && deviation_met;

    return {
      days_elapsed: Math.floor(days_elapsed),
      paper_signal_count,
      live_wr,
      backtest_wr,
      deviation,
      is_ready,
      criteria: { days_met, signals_met, deviation_met },
      has_insufficient_data: paper_signal_count < 5,
    };
  }, [stats, health, createdAt]);

  return {
    data: progress,
    isLoading: isStatsLoading || isHealthLoading,
    error: statsError,
  };
}
