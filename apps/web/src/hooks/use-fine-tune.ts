import { useQuery } from '@tanstack/react-query';
import { ApiError, get } from '../lib/api';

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

export function useFineTuneStats() {
  return useQuery<FineTuneStats, ApiError>({
    queryKey: ['ai', 'fine-tune', 'stats'],
    queryFn: () => get<FineTuneStats>('/ai/fine-tune/stats'),
    refetchInterval: 30000, // Refresh stats every 30 seconds
  });
}
