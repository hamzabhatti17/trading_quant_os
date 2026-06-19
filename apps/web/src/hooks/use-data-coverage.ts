import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';

export interface TimeframeCoverage {
  count: number;
  earliest: string | null;
  latest: string | null;
  years_available: number;
}

export interface PairCoverage {
  '1h': TimeframeCoverage;
  '4h': TimeframeCoverage;
  '1d': TimeframeCoverage;
  [key: string]: TimeframeCoverage;
}

export interface DataCoverageResponse {
  coverage: Record<string, PairCoverage>;
  pairs: string[];
  timeframes: string[];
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
