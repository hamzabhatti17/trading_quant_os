import { useQuery } from '@tanstack/react-query';
import { ApiError, get } from '../lib/api';

export interface DashboardStats {
  activeStrategies: number;
  degradingStrategies: number;
  pendingSignals: number;
  todaySignals: number;
  systemHealth: number;
  winRate: number;
}

export function useDashboardStats() {
  return useQuery<DashboardStats, ApiError>({
    queryKey: ['dashboard-stats'],
    queryFn: async () => {
      const [stratStats, sigStats] = await Promise.all([
        get<{ activeStrategies: number; degradingStrategies: number; systemHealth: number }>('/strategies/stats'),
        get<{ pending_count: number; today_count: number; summary: { win_rate: number } }>('/signals/stats'),
      ]);

      return {
        activeStrategies: stratStats.activeStrategies,
        degradingStrategies: stratStats.degradingStrategies,
        systemHealth: stratStats.systemHealth,
        pendingSignals: sigStats.pending_count,
        todaySignals: sigStats.today_count,
        winRate: sigStats.summary?.win_rate || 0,
      };
    },
    refetchInterval: 60_000,
  });
}
