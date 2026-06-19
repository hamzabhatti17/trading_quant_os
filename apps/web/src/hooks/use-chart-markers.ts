import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { ApiError, get } from '@/lib/api';
import { socket } from '@/lib/socket';
import type { SignalMarker } from '@/components/charts/trading-chart';

interface UseChartMarkersParams {
  symbol: string;
  from?: string;
  to?: string;
  strategyId?: string;
  /** Optional filter — backtest | paper | live */
  type?: 'backtest' | 'paper' | 'live';
  enabled?: boolean;
}

/**
 * Fetch signal markers (entries + exits) for the given pair so they can be
 * rendered on a chart.  Invalidates automatically whenever a new signal is
 * pushed over the websocket so the chart updates in near real-time.
 */
export function useChartMarkers(params: UseChartMarkersParams) {
  const { symbol, from, to, strategyId, type, enabled = true } = params;
  const queryClient = useQueryClient();

  const queryKey = [
    'chart-markers',
    symbol,
    from ?? null,
    to ?? null,
    strategyId ?? null,
    type ?? null,
  ] as const;

  const query = useQuery<SignalMarker[], ApiError>({
    queryKey,
    enabled: enabled && symbol.length > 0,
    staleTime: 30_000,
    queryFn: () => {
      const params: Record<string, string> = {};
      if (from) params.from = from;
      if (to) params.to = to;
      if (strategyId) params.strategy_id = strategyId;
      if (type) params.type = type;
      return get<SignalMarker[]>(`/charts/markers/${encodeURIComponent(symbol)}`, params);
    },
  });

  // Live-refresh markers whenever a new signal is broadcast for this pair.
  // We invalidate on every signal:new — react-query will refetch only the
  // queries that are currently in use (i.e. an open chart).
  useEffect(() => {
    if (!enabled || !symbol) return;

    const handleNewSignal = (signal: { pair?: string } | undefined) => {
      if (!signal || signal.pair === symbol) {
        queryClient.invalidateQueries({ queryKey: ['chart-markers', symbol] });
      }
    };
    const handleUpdatedSignal = (data: { pair?: string } | undefined) => {
      // Closed / updated signals can change exit markers
      if (!data || data.pair === symbol) {
        queryClient.invalidateQueries({ queryKey: ['chart-markers', symbol] });
      }
    };

    socket.on('signal:new', handleNewSignal);
    socket.on('signal:updated', handleUpdatedSignal);

    return () => {
      socket.off('signal:new', handleNewSignal);
      socket.off('signal:updated', handleUpdatedSignal);
    };
  }, [enabled, symbol, queryClient]);

  return query;
}

export type UseChartMarkersResult = ReturnType<typeof useChartMarkers>;
