import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, post, patch } from '../lib/api';
import { Strategy, StrategyStatus, AssetClass, PaginatedResponse, Signal, StrategyHealthMetrics, CreateStrategyInput, UpdateStrategyInput } from '@quant-os/shared-types';

// Re-export for backward compatibility with components that import from this hook
export type { Strategy as StrategyWithHealth };

export function useStrategies(filters?: {
  status?: StrategyStatus;
  asset_class?: AssetClass;
  search?: string;
  page?: number;
  limit?: number;
}) {
  return useQuery<PaginatedResponse<Strategy>, ApiError>({
    queryKey: ['strategies', filters],
    queryFn: async () => {
      const params: Record<string, string> = {};
      if (filters?.status) params.status = filters.status;
      if (filters?.asset_class) params.asset_class = filters.asset_class;
      if (filters?.search) params.search = filters.search;
      if (filters?.page) params.page = String(filters.page);
      if (filters?.limit) params.limit = String(filters.limit);
      return get<PaginatedResponse<Strategy>>('/strategies', params);
    },
  });
}

export function useStrategy(id: string) {
  return useQuery<Strategy, ApiError>({
    queryKey: ['strategies', id],
    queryFn: () => get<Strategy>(`/strategies/${id}`),
    enabled: !!id,
  });
}

export function useStrategyHealth(id: string) {
  return useQuery<StrategyHealthMetrics | null, ApiError>({
    queryKey: ['strategies', id, 'health'],
    queryFn: () => get<StrategyHealthMetrics | null>(`/strategies/${id}/health`),
    enabled: !!id,
  });
}

export function useStrategyHealthHistory(id: string) {
  return useQuery<StrategyHealthMetrics[], ApiError>({
    queryKey: ['strategies', id, 'health-history'],
    queryFn: async () => {
      try {
        return await get<StrategyHealthMetrics[]>(`/strategies/${id}/health-history`, { limit: '30' });
      } catch {
        try {
          const latest = await get<StrategyHealthMetrics | null>(`/strategies/${id}/health`);
          return latest ? [latest] : [];
        } catch {
          return [];
        }
      }
    },
    enabled: !!id,
  });
}

export function useStrategySignals(id: string) {
  return useQuery<PaginatedResponse<Signal>, ApiError>({
    queryKey: ['strategies', id, 'signals'],
    queryFn: async () => {
      return get<PaginatedResponse<Signal>>('/signals', { strategy_id: id, limit: '20' });
    },
    enabled: !!id,
  });
}

export function useStrategyVersions(id: string) {
  return useQuery<Strategy[], ApiError>({
    queryKey: ['strategies', id, 'versions'],
    queryFn: () => get<Strategy[]>(`/strategies/${id}/versions`),
    enabled: !!id,
  });
}

export function useCreateStrategy() {
  const queryClient = useQueryClient();
  return useMutation<Strategy, ApiError, CreateStrategyInput>({
    mutationFn: (body) => post<Strategy>('/strategies', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['strategies'] });
    },
  });
}

export function useUpdateStrategy(id: string) {
  const queryClient = useQueryClient();
  return useMutation<Strategy, ApiError, UpdateStrategyInput>({
    mutationFn: (body) => patch<Strategy>(`/strategies/${id}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['strategies'] });
      queryClient.invalidateQueries({ queryKey: ['strategies', id] });
      queryClient.invalidateQueries({ queryKey: ['strategies', id, 'versions'] });
      queryClient.invalidateQueries({ queryKey: ['strategies', id, 'health'] });
    },
  });
}

export function useTransitionStrategyStatus(id: string) {
  const queryClient = useQueryClient();
  return useMutation<Strategy, ApiError, { new_status: StrategyStatus; notes?: string }>({
    mutationFn: (body) => post<Strategy>(`/strategies/${id}/transition`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['strategies'] });
      queryClient.invalidateQueries({ queryKey: ['strategies', id] });
    },
  });
}

export function useRecalcStrategyHealth(id: string) {
  return useMutation<{ strategy_id: string; status: string }, ApiError, void>({
    mutationFn: () => post<{ strategy_id: string; status: string }>(`/strategies/${id}/recalc`, {}),
  });
}

export interface StrategyWithFullHealth extends Omit<Strategy, 'health'> {
  health: StrategyHealthMetrics | null;
}

export function useStrategyCompare(ids: string[]) {
  return useQuery<StrategyWithFullHealth[], ApiError>({
    queryKey: ['strategies', 'compare', ids],
    queryFn: async () => {
      if (ids.length < 2) return [];
      return get<StrategyWithFullHealth[]>(`/strategies/compare`, { ids: ids.join(',') });
    },
    enabled: ids.length >= 2,
  });
}
