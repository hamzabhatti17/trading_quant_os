import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, post, patch } from '../lib/api';
import {
  Signal,
  SignalStatus,
  SignalOutcome,
  EarlyExitReason,
  AssetClass,
  PaginatedResponse,
  SignalExitAnalysis,
} from '@quant-os/shared-types';

export interface SignalsFilters {
  status?: SignalStatus | SignalStatus[];
  outcome?: SignalOutcome;
  pair?: string;
  strategy_id?: string;
  type?: string;
  asset_class?: AssetClass;
  date_from?: string;
  date_to?: string;
  page?: number;
  limit?: number;
  sort?: string;
}

export function useSignals(filters?: SignalsFilters) {
  return useQuery<PaginatedResponse<Signal>, ApiError>({
    queryKey: ['signals', filters],
    queryFn: async () => {
      const params: Record<string, string> = {};
      if (filters?.pair) params.pair = filters.pair;
      if (filters?.strategy_id) params.strategy_id = filters.strategy_id;
      if (filters?.type) params.type = filters.type;
      if (filters?.date_from) params.date_from = filters.date_from;
      if (filters?.date_to) params.date_to = filters.date_to;
      if (filters?.sort) params.sort = filters.sort;

      // If backend only takes one status, and we have one status, send it
      if (filters?.status && !Array.isArray(filters.status)) {
        params.status = filters.status;
      }
      if (filters?.outcome) {
        params.outcome = filters.outcome;
      }

      // Fetch a larger page size or let pagination handle it
      params.page = String(filters?.page || 1);
      params.limit = String(filters?.limit || 100);

      const response = await get<PaginatedResponse<Signal>>('/signals', params);

      // Post-filtering on the client if filters require it (e.g. multi-select status, asset class)
      let filteredItems = response.items;

      if (filters?.status && Array.isArray(filters.status) && filters.status.length > 0) {
        filteredItems = filteredItems.filter((item) =>
          filters.status!.includes(item.status)
        );
      }
      if (filters?.asset_class) {
        filteredItems = filteredItems.filter((item) => item.asset_class === filters.asset_class);
      }

      return {
        ...response,
        items: filteredItems,
        total: filteredItems.length === response.items.length ? response.total : filteredItems.length,
      };
    },
  });
}

export function useSignal(id: string) {
  return useQuery<Signal & { exitAnalysis?: SignalExitAnalysis }, ApiError>({
    queryKey: ['signals', id],
    queryFn: () => get<Signal & { exitAnalysis?: SignalExitAnalysis }>(`/signals/${id}`),
    enabled: !!id,
  });
}

export function useUpdateSignalStatus() {
  const queryClient = useQueryClient();
  return useMutation<Signal, ApiError, { id: string; status: SignalStatus; human_notes?: string | null }>({
    mutationFn: ({ id, status, human_notes }) =>
      patch<Signal>(`/signals/${id}/status`, { status, human_notes }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['signals'] });
      queryClient.invalidateQueries({ queryKey: ['signals', data.id] });
      queryClient.invalidateQueries({ queryKey: ['strategies'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
    },
  });
}

export function useRecordSignalOutcome() {
  const queryClient = useQueryClient();
  return useMutation<
    Signal,
    ApiError,
    { id: string; outcome: SignalOutcome; actual_pnl?: number | null; human_notes?: string | null; close_price?: number | null }
  >({
    mutationFn: ({ id, outcome, actual_pnl, human_notes, close_price }) =>
      post<Signal>(`/signals/${id}/outcome`, { outcome, actual_pnl, human_notes, close_price }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['signals'] });
      queryClient.invalidateQueries({ queryKey: ['signals', data.id] });
      queryClient.invalidateQueries({ queryKey: ['strategies'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
    },
  });
}

export function useRecordSignalEarlyExit() {
  const queryClient = useQueryClient();
  return useMutation<
    Signal,
    ApiError,
    { id: string; exit_price: number; reason: EarlyExitReason; zone_type: string; human_notes?: string | null }
  >({
    mutationFn: ({ id, exit_price, reason, zone_type, human_notes }) =>
      post<Signal>(`/signals/${id}/early-exit`, { exit_price, reason, zone_type, human_notes }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['signals'] });
      queryClient.invalidateQueries({ queryKey: ['signals', data.id] });
      queryClient.invalidateQueries({ queryKey: ['strategies'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
    },
  });
}

export function useRecordSignalNotTaken() {
  const queryClient = useQueryClient();
  return useMutation<
    Signal,
    ApiError,
    { id: string; reason: 'missed' | 'chose_skip'; notes?: string | null }
  >({
    mutationFn: ({ id, reason, notes }) =>
      post<Signal>(`/signals/${id}/not-taken`, { reason, notes }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['signals'] });
      queryClient.invalidateQueries({ queryKey: ['signals', data.id] });
      queryClient.invalidateQueries({ queryKey: ['strategies'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
    },
  });
}

export function useReanalyzeSignal() {
  const queryClient = useQueryClient();
  return useMutation<{ success: boolean; message?: string }, ApiError, { id: string }>({
    mutationFn: ({ id }) =>
      post<{ success: boolean; message?: string }>(`/ai/signals/${id}/analyze`, {}),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['signals'] });
      queryClient.invalidateQueries({ queryKey: ['signals', variables.id] });
    },
  });
}

export function useManualValidateSignal() {
  const queryClient = useQueryClient();
  return useMutation<
    Signal,
    ApiError,
    { id: string; exit_correct?: boolean; skip_validated?: boolean; notes?: string | null }
  >({
    mutationFn: ({ id, exit_correct, skip_validated, notes }) =>
      post<Signal>(`/signals/${id}/manual-validate`, { exit_correct, skip_validated, notes }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['signals'] });
      queryClient.invalidateQueries({ queryKey: ['signals', data.id] });
      queryClient.invalidateQueries({ queryKey: ['strategies'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
    },
  });
}
