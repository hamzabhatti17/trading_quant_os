import { useQuery } from '@tanstack/react-query';

import { ApiError, get } from '@/lib/api';

/** [price, size]; in the depth curves the size is cumulative. */
export type BookLevel = [number, number];

export interface OrderBookView {
  pair: string;
  updated_at: string;
  /** Price grouping of `bids` / `asks`, and the groupings that can be asked for. */
  step: number;
  steps: number[];
  mid: number;
  best_bid: number;
  best_ask: number;
  /** Resting size within 1 % of the price; null while not fully known. */
  bid_depth_1pct: number | null;
  ask_depth_1pct: number | null;
  bid_wall_price: number | null;
  bid_wall_size: number | null;
  ask_wall_price: number | null;
  ask_wall_size: number | null;
  /** Best price first. */
  bids: BookLevel[];
  asks: BookLevel[];
  depth_bids: BookLevel[];
  depth_asks: BookLevel[];
  /** Market buys and sells of the last `seconds` seconds. */
  flow: { seconds: number; buy: number; sell: number };
}

/** The live order book, asked for every second while the panel is open. */
export function useOrderBook(symbol: string, step: number | null, rows: number) {
  return useQuery<OrderBookView, ApiError>({
    queryKey: ['order-book', symbol, step, rows],
    queryFn: () =>
      get<OrderBookView>(`/market-data/order-book/${encodeURIComponent(symbol)}`, {
        rows: String(rows),
        ...(step ? { step: String(step) } : {}),
      }),
    // 404: this pair is not recorded, asking again changes nothing.
    refetchInterval: (query) => (query.state.error?.statusCode === 404 ? false : 1_000),
    retry: false,
    staleTime: 0,
    gcTime: 10_000,
    // Keep the old rows while another grouping loads, but never another pair's.
    placeholderData: (previous) => (previous?.pair === symbol ? previous : undefined),
  });
}
