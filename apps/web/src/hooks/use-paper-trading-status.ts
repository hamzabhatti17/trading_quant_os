import { useQuery } from '@tanstack/react-query';
import { config } from '../lib/config';

export interface PaperTraderRunning {
  running?: boolean;
  connected?: boolean;
  pairs?: string[];
  reconnect_count?: number;
  [key: string]: unknown;
}

/** The real-time candle feed. It runs (and saves candles) whether or not a trader is running. */
export interface LiveFeedStatus {
  enabled?: boolean;
  connected?: boolean;
  streams_live?: number;
  streams_total?: number;
  candles_stored?: number;
  last_message_at?: string | null;
}

export interface OpenPaperTrade {
  pair: string;
  direction: 'long' | 'short';
  entry_price: number;
  sl_price: number;
  tp_price: number;
  planned_rr: number;
  opened_at: string;
  expiry_at: string;
  max_favorable_r: number;
  max_adverse_r?: number;
  last_price?: number;
  candles_seen?: number;
  signal_id: string;
  strategy_id: string;
  source: 'binance' | 'oanda';
}

export interface PaperTradingStatus {
  binance: PaperTraderRunning;
  oanda: PaperTraderRunning;
  open_trades: OpenPaperTrade[];
  running: boolean;
  feed: LiveFeedStatus | null;
}

interface RawPaperTradingStatus {
  status?: {
    running?: boolean;
    binance?: PaperTraderRunning & { stream?: LiveFeedStatus };
    oanda?: PaperTraderRunning;
  };
  open_trades?: OpenPaperTrade[];
}

async function fetchPaperTradingStatus(): Promise<PaperTradingStatus> {
  const url = `${config.QUANT_ENGINE_URL}/paper-trading/status`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Paper trading status request failed: ${res.status}`);
  }
  const json = (await res.json()) as RawPaperTradingStatus;
  const binance: PaperTraderRunning = json.status?.binance ?? { running: false };
  const oanda: PaperTraderRunning = json.status?.oanda ?? { running: false };
  return {
    binance,
    oanda,
    open_trades: json.open_trades ?? [],
    running: Boolean(json.status?.running ?? (binance.running || oanda.running)),
    feed: json.status?.binance?.stream ?? null,
  };
}

export function usePaperTradingStatus() {
  return useQuery<PaperTradingStatus, Error>({
    queryKey: ['paper-trading-status'],
    queryFn: fetchPaperTradingStatus,
    refetchInterval: 10_000,
    refetchOnWindowFocus: true,
    staleTime: 5_000,
  });
}
