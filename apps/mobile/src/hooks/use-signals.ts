import { Signal, SignalStatus, SignalOutcome, EarlyExitReason, PaginatedResponse } from '@quant-os/shared-types';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';

import { ApiError, get, patch, post } from '../lib/api';

export interface SignalsFilters {
  status?: SignalStatus;
  pair?: string;
  strategy_id?: string;
  page?: number;
  limit?: number;
}

export function useSignals(filters?: SignalsFilters) {
  return useQuery<PaginatedResponse<Signal>, ApiError>({
    queryKey: ['signals', filters],
    queryFn: async () => {
      const params: Record<string, string> = {
        page: String(filters?.page ?? 1),
        limit: String(filters?.limit ?? 50),
      };
      if (filters?.status) params.status = filters.status;
      if (filters?.pair) params.pair = filters.pair;
      if (filters?.strategy_id) params.strategy_id = filters.strategy_id;
      return get<PaginatedResponse<Signal>>('/signals', params);
    },
  });
}

export function useSignal(id: string) {
  return useQuery<Signal, ApiError>({
    queryKey: ['signals', id],
    queryFn: () => get<Signal>(`/signals/${id}`),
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
    },
  });
}

export function useRecordSignalNotTaken() {
  const queryClient = useQueryClient();
  return useMutation<Signal, ApiError, { id: string; reason: 'missed' | 'chose_skip'; notes?: string | null }>({
    mutationFn: ({ id, reason, notes }) =>
      post<Signal>(`/signals/${id}/not-taken`, { reason, notes }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['signals'] });
      queryClient.invalidateQueries({ queryKey: ['signals', data.id] });
    },
  });
}

export function useRecordOutcome() {
  const queryClient = useQueryClient();
  return useMutation<
    Signal,
    ApiError,
    { id: string; outcome: SignalOutcome; close_price?: number | null }
  >({
    mutationFn: ({ id, outcome, close_price }) =>
      post<Signal>(`/signals/${id}/outcome`, { outcome, close_price }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['signals'] });
      queryClient.invalidateQueries({ queryKey: ['signals', data.id] });
    },
  });
}

export function useRecordEarlyExit() {
  const queryClient = useQueryClient();
  return useMutation<
    Signal,
    ApiError,
    {
      id: string;
      exit_price: number;
      reason: EarlyExitReason;
      zone_type?: string | null;
    }
  >({
    mutationFn: ({ id, exit_price, reason, zone_type }) =>
      post<Signal>(`/signals/${id}/early-exit`, { exit_price, reason, zone_type }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['signals'] });
      queryClient.invalidateQueries({ queryKey: ['signals', data.id] });
    },
  });
}

export interface ExitSuggestionResponse {
  available: boolean;
  reason?: string;
  suggestion_type?: 'hold' | 'early_exit';
  reasoning?: string;
  confidence?: number;
  historical_basis?: {
    total_samples?: number;
    win_rate_hold?: number;
    win_rate_exit?: number;
    avg_r_hold?: number;
    avg_r_exit?: number;
    [key: string]: any;
  } | null;
}

export interface LiveRResponse {
  current_r: number;
  current_price: number;
  last_updated: string;
}

export function useExitSuggestion(id: string, enabled: boolean = true) {
  return useQuery<ExitSuggestionResponse, ApiError>({
    queryKey: ['signals', id, 'exit-suggestion'],
    queryFn: () => get<ExitSuggestionResponse>(`/signals/${id}/exit-suggestion`),
    enabled: !!id && enabled,
    staleTime: 10 * 1000,
  });
}

export function useLiveR(id: string, enabled: boolean = true) {
  return useQuery<LiveRResponse, ApiError>({
    queryKey: ['signals', id, 'live-r'],
    queryFn: () => get<LiveRResponse>(`/signals/${id}/live-r`),
    enabled: !!id && enabled,
    staleTime: 5 * 1000,
  });
}
