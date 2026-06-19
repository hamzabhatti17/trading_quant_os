import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, post } from '../lib/api';

export interface PaperTradingControlResponse {
  status?: string;
  traders?: {
    running?: boolean;
    binance?: { running?: boolean; connected?: boolean; pairs?: string[] };
    oanda?: { running?: boolean; connected?: boolean; pairs?: string[] };
  };
  message?: string;
}

export function useStartPaperTrading() {
  const queryClient = useQueryClient();
  return useMutation<PaperTradingControlResponse, ApiError, void>({
    mutationFn: () => post<PaperTradingControlResponse>('/paper-trading/start'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['paper-trading-status'] });
    },
  });
}

export function useStopPaperTrading() {
  const queryClient = useQueryClient();
  return useMutation<PaperTradingControlResponse, ApiError, void>({
    mutationFn: () => post<PaperTradingControlResponse>('/paper-trading/stop'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['paper-trading-status'] });
    },
  });
}
