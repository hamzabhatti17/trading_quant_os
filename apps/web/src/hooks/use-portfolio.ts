import type { PortfolioOverview } from '@quant-os/shared-types';
import { useQuery } from '@tanstack/react-query';

import { get } from '../lib/api';

export function usePortfolio() {
  return useQuery<PortfolioOverview, Error>({
    queryKey: ['portfolio'],
    queryFn: () => get<PortfolioOverview>('/portfolio'),
    refetchInterval: 15_000,
  });
}
