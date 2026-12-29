/** sent: order on its way; open: filled; closed: finished; rejected: no position was opened. */
export type ExchangeTradeState = 'sent' | 'open' | 'closed' | 'rejected';

/** A paper trade repeated on the Binance futures testnet. */
export interface ExchangeTrade {
  id: string;
  signal_id: string;
  strategy_name: string;
  pair: string;
  direction: 'long' | 'short';
  state: ExchangeTradeState;
  qty: number | null;
  leverage: number | null;
  /** Entry price of the paper trade. */
  planned_entry: number;
  entry_price: number | null;
  exit_price: number | null;
  sl_price: number;
  tp_price: number;
  exit_reason: string | null;
  /** Stop order confirmed by the exchange. */
  stop_on_exchange: boolean;
  /** After fees and funding, in USDT. */
  pnl: number | null;
  /** Worse (+) or better (-) entry than planned, as a fraction of the stop distance. */
  slippage_r: number | null;
  /** Result of the paper trade and of this one, in R. */
  paper_r: number | null;
  exchange_r: number | null;
  note: string | null;
  sent_at: string;
  fill_ms: number | null;
  closed_at: string | null;
}

export interface ExchangeOverview {
  /** False until SECRETS_KEY is set on the server. */
  configured: boolean;
  connected: boolean;
  key_hint: string | null;
  enabled: boolean;
  /** Set when the exchange and our records disagree; no new orders until an admin clears it. */
  frozen_reason: string | null;
  /** Last problem talking to the exchange. */
  problem: string | null;
  checked_at: string | null;
  balance: number | null;
  available: number | null;
  strategies: Array<{ id: string; name: string; status: string; selected: boolean }>;
  trades: ExchangeTrade[];
}

export interface TwoFactorState {
  available: boolean;
  enabled: boolean;
}
