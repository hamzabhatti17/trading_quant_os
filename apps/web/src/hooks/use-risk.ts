import type { AuditEntry, AuditKind, RiskBook, RiskLimits, RiskOverview } from '@quant-os/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { apiRequest, del, get, post } from '../lib/api';

export function useRisk(book: RiskBook) {
  return useQuery<RiskOverview, Error>({
    queryKey: ['risk', book],
    queryFn: () => get<RiskOverview>('/risk', { book }),
    refetchInterval: 15_000,
  });
}

export function useAudit(kind: AuditKind | 'all', enabled: boolean) {
  return useQuery<AuditEntry[], Error>({
    queryKey: ['risk-audit', kind],
    queryFn: () => get<AuditEntry[]>('/risk/audit', kind === 'all' ? { limit: '50' } : { kind, limit: '50' }),
    refetchInterval: 30_000,
    enabled,
  });
}

/** Every change on the Risk page: runs it, says how it went and reloads the page's data. */
export function useRiskAction<V, T = null>(run: (input: V) => Promise<T>, done?: string) {
  const queryClient = useQueryClient();
  return useMutation<T, Error, V>({
    mutationFn: run,
    onSuccess: () => {
      if (done) toast.success(done);
      void queryClient.invalidateQueries({ queryKey: ['risk'] });
      void queryClient.invalidateQueries({ queryKey: ['risk-audit'] });
    },
    onError: (err) => toast.error('Not done', { description: err.message }),
  });
}

export const riskApi = {
  halt: (reason: string) => post<null>('/risk/halt', { reason }),
  resume: (reason: string) => post<null>('/risk/resume', { reason, confirm: 'RESUME' }),
  pause: (x: { id: string; paused: boolean; reason: string }) =>
    post<null>(`/risk/strategies/${x.id}/pause`, { paused: x.paused, reason: x.reason }),
  setLimits: (limits: RiskLimits) =>
    apiRequest<null>('/risk/limits', { method: 'PUT', body: JSON.stringify(limits) }),
  telegramLink: () => post<{ url: string }>('/risk/telegram/link'),
  telegramConfirm: () => post<{ chat_name: string }>('/risk/telegram/confirm'),
  telegramTest: () => post<null>('/risk/telegram/test'),
  telegramOff: () => del<null>('/risk/telegram'),
};
