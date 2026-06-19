import { useQuery } from '@tanstack/react-query';
import { ApiError, get } from '../lib/api';
import { Signal, PaginatedResponse } from '@quant-os/shared-types';

export function useRecentSignals() {
  return useQuery<Signal[], ApiError>({
    queryKey: ['signals', 'recent'],
    queryFn: async () => {
      const response = await get<PaginatedResponse<Signal>>('/signals', {
        limit: '10',
        sort: 'triggered_at:desc',
      });
      return response.items;
    },
  });
}
