import { GateCheck } from './gate.types';

/** Paper trades and live signals are counted separately. */
export type RiskBook = 'paper' | 'live';

/** Every limit the pre-trade gate enforces. Percentages are of the starting capital. */
export interface RiskLimits {
  /** Used for position sizes and to turn R into money. */
  capital: number;
  risk_per_trade_pct: number;
  /** New trades stop until the next UTC day. */
  max_daily_loss_pct: number;
  /** Trading halts until an admin resumes it. */
  max_weekly_loss_pct: number;
  /** Fall from the highest equity; trading halts until an admin resumes it. */
  max_drawdown_pct: number;
  max_open_positions: number;
  /** Open trades in one direction within an asset class (coins move together). */
  max_same_direction: number;
  /** Total size of open trades, as a multiple of the equity. */
  max_exposure: number;
  /** A strategy is paused after this many losses in a row. */
  max_losses_in_row: number;
  max_price_age_seconds: number;
  /** How far price may have moved from the entry, as a fraction of the stop distance. */
  max_entry_drift_r: number;
  max_spread_pct: number;
  /** How far the price may be from the futures mark price (a flash wick or a broken feed), in %. */
  max_mark_gap_pct: number;
  /** No new trades around a high-impact release or headline. */
  news_blackout: boolean;
}

export interface RiskDecision {
  allowed: boolean;
  checks: GateCheck[];
}

export interface RiskPosition {
  signal_id: string;
  strategy_id: string;
  strategy_name: string;
  pair: string;
  direction: 'long' | 'short';
  entry_price: number;
  sl_price: number;
  tp_price: number;
  price: number | null;
  /** Open result in R before costs; null without a recent price. */
  r: number | null;
  risk_pct: number;
  /** Position value in money. */
  notional: number;
  pnl: number | null;
  opened_at: string;
}

export interface EquityPoint {
  at: string;
  equity: number;
  /** Fall from the highest equity so far, in percent. */
  drawdown_pct: number;
}

export interface StrategyRisk {
  id: string;
  name: string;
  status: string;
  paused: boolean;
  paused_reason: string | null;
  closed_trades: number;
  net_r: number;
  win_rate: number;
  backtest_win_rate: number;
  losses_in_row: number;
  /** "waiting" until there are enough paper trades to judge. */
  drift: 'waiting' | 'ok' | 'warning';
}

export interface RiskOverview {
  book: RiskBook;
  limits: RiskLimits;
  halt: { halted: boolean; reason: string | null; at: string | null; by: string | null };
  equity: number;
  realised_pnl: number;
  open_pnl: number;
  closed_trades: number;
  daily_pct: number;
  weekly_pct: number;
  drawdown_pct: number;
  exposure: number;
  positions: RiskPosition[];
  curve: EquityPoint[];
  strategies: StrategyRisk[];
  telegram: { configured: boolean; linked: boolean; chat_name: string | null };
}

export type AuditKind = 'signal' | 'decision' | 'setting' | 'kill_switch' | 'strategy' | 'alert' | 'order';

export interface AuditEntry {
  id: number;
  at: string;
  kind: AuditKind;
  actor: string;
  message: string;
  pair: string | null;
  strategy_id: string | null;
  signal_id: string | null;
  detail: Record<string, unknown> | null;
}
