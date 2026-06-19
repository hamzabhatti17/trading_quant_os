import { useQuery } from '@tanstack/react-query';

import { ApiError, get } from '@/lib/api';
import type { CandleData } from '@/components/charts/trading-chart';

interface UseChartDataParams {
  symbol: string;
  timeframe?: string;
  from?: string;
  to?: string;
  limit?: number;
  /** Disable the query when true (e.g. waiting for a symbol selection) */
  enabled?: boolean;
}

interface OHLCVResponse {
  candles: CandleData[];
  count: number;
  error?: string;
}

/**
 * Fetch OHLCV candles for a symbol from the charts API.
 * Caches results aggressively because historic candle data rarely changes.
 */
export function useChartData(params: UseChartDataParams) {
  const { symbol, timeframe = '1h', from, to, limit = 500, enabled = true } = params;

  return useQuery<OHLCVResponse, ApiError>({
    queryKey: ['chart', symbol, timeframe, from ?? null, to ?? null, limit],
    enabled: enabled && symbol.length > 0,
    staleTime: 30_000,
    queryFn: async () => {
      const query: Record<string, string> = { timeframe };
      if (from) query.from = from;
      if (to) query.to = to;
      query.limit = String(limit);

      let attempts = 0;
      while (true) {
        try {
          return await get<OHLCVResponse>(`/charts/ohlcv/${encodeURIComponent(symbol)}`, query);
        } catch (err: any) {
          attempts++;
          if (attempts >= 3) {
            console.error('useChartData: failed to fetch chart data after 3 attempts', err);
            return {
              candles: [],
              count: 0,
              error: err instanceof Error ? err.message : String(err),
            } as OHLCVResponse;
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    },
  });
}

export type UseChartDataResult = ReturnType<typeof useChartData>;
