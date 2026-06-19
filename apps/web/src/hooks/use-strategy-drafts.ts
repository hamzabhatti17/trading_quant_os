import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, post } from '../lib/api';

export interface StrategyDraft {
  id: string;
  name: string;
  hypothesis: string;
  entry_conditions: string[];
  exit_conditions: string[];
  session_recommendation: string[];
  pair_recommendation: string[];
  expected_rr: string;
  confidence_in_hypothesis: string;
  reasoning: string;
  warnings: string[];
  rules_json_draft: Record<string, any>;
  inspiration_type: 'improve_existing' | 'new_approach' | 'fix_weakness';
  source_strategy_id: string | null;
  generated_strategy_id: string | null;
  is_approved: boolean;
  is_rejected: boolean;
  rejection_reason: string | null;
  generated_at: string;
  reviewed_at: string | null;
}

export interface StrategyDraftInput {
  asset_class: string;
  pairs: string[];
  sessions: string[];
  inspiration: 'improve_existing' | 'new_approach' | 'fix_weakness';
  existing_strategy_id?: string;
  target_rr: number;
  notes?: string;
}

export function useStrategyDrafts() {
  return useQuery<StrategyDraft[], ApiError>({
    queryKey: ['strategy-drafts'],
    queryFn: () => get<StrategyDraft[]>('/ai/strategy-drafts').then((res: any) => res.data || []),
  });
}

export function useGenerateStrategyDraft() {
  const queryClient = useQueryClient();
  return useMutation<{ job_id: string; status: string; data?: StrategyDraft }, ApiError, StrategyDraftInput>({
    mutationFn: (body) => post<{ job_id: string; status: string; data?: StrategyDraft }>('/ai/strategy-drafts/generate', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['strategy-drafts'] });
    },
  });
}

export function useApproveStrategyDraft() {
  const queryClient = useQueryClient();
  return useMutation<{ strategy_id: string }, ApiError, string>({
    mutationFn: (id) => post<{ strategy_id: string }>(`/ai/strategy-drafts/${id}/approve`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['strategy-drafts'] });
      queryClient.invalidateQueries({ queryKey: ['strategies'] });
    },
  });
}

export function useRejectStrategyDraft() {
  const queryClient = useQueryClient();
  return useMutation<{ success: boolean }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => post<{ success: boolean }>(`/ai/strategy-drafts/${id}/reject`, { reason }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['strategy-drafts'] });
    },
  });
}
