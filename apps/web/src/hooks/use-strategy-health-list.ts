import { useQuery } from '@tanstack/react-query';
import { ApiError, get } from '../lib/api';
import { Strategy, PaginatedResponse } from '@quant-os/shared-types';

export function useStrategyHealthList() {
  return useQuery<Strategy[], ApiError>({
    queryKey: ['strategies', 'health-list'],
    queryFn: async () => {
      const response = await get<PaginatedResponse<Strategy>>('/strategies', {
        limit: '20',
        sort: 'health_score:asc',
      });
      return response.items;
    },
  });
}
