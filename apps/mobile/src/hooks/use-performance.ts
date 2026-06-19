import { useQuery } from '@tanstack/react-query';

import { ApiError, get } from '../lib/api';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface SignalStats {
  total: number;
  wins: number;
  losses: number;
  breakevens: number;
  early_exits: number;
  not_taken: number;
  win_rate: number;
  avg_planned_rr: number;
  avg_actual_rr: number;
  r_capture_rate: number;
  early_exit_accuracy: number;
  skip_accuracy: number;
  missed_r_per_trade: number;
  bySession: SessionStat[];
  byPair: PairStat[];
}

export interface SessionStat {
  session: string;
  count: number;
  wins: number;
  losses: number;
  win_rate: number;
  avg_planned_rr: number;
  avg_actual_rr: number;
  r_capture: number;
}

export interface PairStat {
  pair: string;
  asset_class: string;
  count: number;
  wins: number;
  losses: number;
  win_rate: number;
  avg_planned_rr: number;
  avg_actual_rr: number;
  r_capture: number;
  early_exit_accuracy: number;
  skip_accuracy: number;
}

export type PeriodDays = 7 | 30 | 90;

// ─── Hooks ───────────────────────────────────────────────────────────────────

export function useSignalStats(days: PeriodDays) {
  return useQuery<SignalStats, ApiError>({
    queryKey: ['signal-stats', days],
    queryFn: () =>
      get<SignalStats>('/signals/stats', { days: String(days) }),
    staleTime: 2 * 60 * 1000, // 2 min
  });
}

export function useSessionStats(days: PeriodDays) {
  return useQuery<SessionStat[], ApiError>({
    queryKey: ['signal-stats-sessions', days],
    queryFn: () =>
      get<SessionStat[]>('/signals/stats/sessions', { days: String(days) }),
    staleTime: 2 * 60 * 1000,
  });
}

export function usePairStats(days: PeriodDays) {
  return useQuery<PairStat[], ApiError>({
    queryKey: ['signal-stats-pairs', days],
    queryFn: () =>
      get<PairStat[]>('/signals/stats/pairs', { days: String(days) }),
    staleTime: 2 * 60 * 1000,
  });
}
