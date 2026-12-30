import type { EquityPoint } from './risk.types';

/** One paper order. Negative quantity sells. */
export interface PortfolioTrade {
  coin: string;
  qty: number;
  /** Middle of the order book, and the average price the order would have got. */
  mid: number;
  fill: number;
  /** Fee and slippage, in USDT. */
  cost: number;
}

export interface PortfolioPosition {
  coin: string;
  qty: number;
  price: number;
  /** Signed value in USDT. */
  notional: number;
  /** Since the position was opened, after costs and funding up to the last run. */
  pnl: number;
}

export type PortfolioCheckState = 'waiting' | 'ok' | 'failed';

export interface PortfolioCheck {
  label: string;
  value: string;
  needs: string;
  state: PortfolioCheckState;
}

export interface PortfolioOverview {
  capital: number;
  /** Null until the first run. */
  started_at: string | null;
  last_run_at: string | null;
  next_run_at: string;
  halted: boolean;
  /** Calendar days since the start, and how many are needed for a verdict. */
  days: number;
  days_needed: number;
  /** With prices of now, or of the last run when `live` is false. */
  live: boolean;
  equity: number;
  drawdown_pct: number;
  exposure: number;
  price_pnl: number;
  funding_pnl: number;
  costs: number;
  positions: PortfolioPosition[];
  /** Orders of the last run. */
  trades: PortfolioTrade[];
  curve: EquityPoint[];
  checks: PortfolioCheck[];
}
