import { useQuery } from '@tanstack/react-query';
import { StrategyGate } from '@quant-os/shared-types';

import { ApiError, get } from '../lib/api';

/** What the strategy has proven so far. The API applies the same gate on every promotion. */
export function useStrategyGate(strategyId: string) {
  return useQuery<StrategyGate, ApiError>({
    queryKey: ['strategies', strategyId, 'gate'],
    queryFn: () => get<StrategyGate>(`/strategies/${strategyId}/gate`),
    enabled: !!strategyId,
  });
}
