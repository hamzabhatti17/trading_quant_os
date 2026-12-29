import type { ExchangeOverview, TwoFactorState } from '@quant-os/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { apiRequest, get, post } from '../lib/api';

export function useExchange() {
  return useQuery<ExchangeOverview, Error>({
    queryKey: ['exchange'],
    queryFn: () => get<ExchangeOverview>('/exchange'),
    refetchInterval: 5_000,
  });
}

export function useTwoFactor() {
  return useQuery<TwoFactorState, Error>({
    queryKey: ['two-factor'],
    queryFn: () => get<TwoFactorState>('/auth/2fa'),
    staleTime: 300_000,
  });
}

/** A change on the Testnet orders page: runs it, says how it went and reloads the page's data. */
export function useExchangeAction<V, T = null>(run: (input: V) => Promise<T>, done?: string) {
  const queryClient = useQueryClient();
  return useMutation<T, Error, V>({
    mutationFn: run,
    onSuccess: () => {
      if (done) toast.success(done);
      for (const key of ['exchange', 'two-factor', 'risk']) void queryClient.invalidateQueries({ queryKey: [key] });
    },
    onError: (err) => toast.error('Not done', { description: err.message }),
  });
}

export const exchangeApi = {
  connect: (x: { key: string; secret: string; code: string }) => post<null>('/exchange/connect', x),
  disconnect: () => post<null>('/exchange/disconnect'),
  settings: (x: { enabled: boolean; strategy_ids: string[]; code: string }) =>
    apiRequest<null>('/exchange/settings', { method: 'PUT', body: JSON.stringify(x) }),
  unfreeze: (x: { reason: string; code: string }) => post<null>('/exchange/unfreeze', x),
  closeAll: (reason: string) => post<{ left: string[] }>('/exchange/close-all', { reason }),
  setup2fa: () => post<{ secret: string; uri: string }>('/auth/2fa/setup'),
  enable2fa: (code: string) => post<null>('/auth/2fa/enable', { code }),
  disable2fa: (code: string) => post<null>('/auth/2fa/disable', { code }),
};
