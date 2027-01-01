import { useQuery } from '@tanstack/react-query';
import { get } from '../lib/api';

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
  /** "PAIR:timeframe" of every stream whose newest candle is overdue. */
  stale_streams?: string[];
  /** Times a stream fell behind and was refilled since the engine started. */
  repairs?: number;
  last_message_at?: string | null;
}

/** The order book and trades recorder. */
export interface OrderFlowStatus {
  enabled?: boolean;
  connected?: boolean;
  pairs?: string[];
  books_live?: number;
  last_saved?: string | null;
}

/** The futures recorder: mark price, funding, open interest and liquidations. */
export interface DerivativesStatus {
  enabled?: boolean;
  connected?: boolean;
  pairs?: string[];
  not_listed?: string[];
  live?: number;
  stale_pairs?: string[];
  liquidations_seen?: number;
  last_saved?: string | null;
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
  orderFlow: OrderFlowStatus | null;
  derivatives: DerivativesStatus | null;
}

interface RawPaperTradingStatus {
  status?: {
    running?: boolean;
    binance?: PaperTraderRunning & { stream?: LiveFeedStatus };
    oanda?: PaperTraderRunning;
    order_flow?: OrderFlowStatus;
    derivatives?: DerivativesStatus;
  };
  open_trades?: OpenPaperTrade[];
}

async function fetchPaperTradingStatus(): Promise<PaperTradingStatus> {
  const json = await get<RawPaperTradingStatus>('/paper-trading/status');
  const binance: PaperTraderRunning = json.status?.binance ?? { running: false };
  const oanda: PaperTraderRunning = json.status?.oanda ?? { running: false };
  return {
    binance,
    oanda,
    open_trades: json.open_trades ?? [],
    running: Boolean(json.status?.running ?? (binance.running || oanda.running)),
    feed: json.status?.binance?.stream ?? null,
    orderFlow: json.status?.order_flow ?? null,
    derivatives: json.status?.derivatives ?? null,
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
