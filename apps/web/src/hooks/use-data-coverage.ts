import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';

export interface TimeframeCoverage {
  count: number;
  earliest: string | null;
  latest: string | null;
  years_available: number;
  /** Candles absent between the first and last one; null for markets that close. */
  missing: number | null;
  /** True when a round-the-clock pair is overdue for its next candle; null for other markets. */
  stale: boolean | null;
  /** True while the engine is still counting this stream after a start. */
  pending: boolean;
}

export type PairCoverage = Record<string, TimeframeCoverage | undefined>;

export interface DataCoverageResponse {
  coverage: Record<string, PairCoverage | undefined>;
  pairs: string[];
  timeframes: string[];
  database_bytes: number | null;
}

export interface UseDataCoverageOptions {
  pairs?: string[];
  timeframes?: string[];
  refetchInterval?: number;
}

export function useDataCoverage(options: UseDataCoverageOptions = {}) {
  const params: Record<string, string> = {};
  if (options.pairs?.length) params.pairs = options.pairs.join(',');
  if (options.timeframes?.length) params.timeframes = options.timeframes.join(',');

  return useQuery<DataCoverageResponse, Error>({
    queryKey: ['data-coverage', params],
    queryFn: () => get<DataCoverageResponse>('/market-data/coverage', params),
    refetchInterval: options.refetchInterval ?? 60_000,
    staleTime: 30_000,
    retry: 2,
  });
}
