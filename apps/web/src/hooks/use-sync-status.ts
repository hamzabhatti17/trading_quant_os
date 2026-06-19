import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';

export interface SyncStatusResponse {
  running: boolean;
  started?: string;          // ISO timestamp — present when running
  last_result?: {
    status: string;
    started_at: string;
    duration_seconds: number;
    total_new_candles: number;
    total_jobs: number;
    skipped: number;
    failed: number;
    errors: { asset: string; error: string }[];
  };
  error?: string;            // present if last sync errored
}

export function useSyncStatus() {
  return useQuery<SyncStatusResponse, Error>({
    queryKey: ['sync-status'],
    queryFn: () => get<SyncStatusResponse>('/market-data/sync/status'),
    // Poll fast while syncing, otherwise every 60s
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.running ? 3_000 : 60_000;
    },
    staleTime: 2_000,
    retry: 1,
  });
}
