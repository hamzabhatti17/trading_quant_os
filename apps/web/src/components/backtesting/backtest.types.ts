/**
 * Type definitions for the Backtesting Lab.
 *
 * The shape of these objects mirrors what the Python quant engine returns
 * from `GET /backtest/{job_id}/report` and `GET /backtest/{job_id}/trades`.
 * Finished runs are stored in the database by the API.
 */

import { GateCheck } from '@quant-os/shared-types';

export type BacktestOutcome = 'win' | 'loss' | 'breakeven' | 'early_exit' | 'expired' | 'not_taken';

export interface BacktestBreakdownStat {
  count: number;
  win_rate: number;
  avg_rr: number;
}

export interface BacktestTrade {
  entry_time: string;
  exit_time: string | null;
  pair: string;
  direction: 'long' | 'short';
  entry_price: number;
  sl_price: number;
  tp_price: number;
  planned_rr: number;
  actual_rr: number | null;
  outcome: BacktestOutcome;
  /** Result after costs; gross_r is before costs. */
  pnl_r: number;
  gross_r: number;
  cost_r: number;
  session: string;
  market_regime: string;
  htf_bias: string;
  max_favorable_r: number;
  max_adverse_r: number;
  candles_in_trade: number;
}

export interface PeriodStats {
  start: string;
  end: string;
  trades: number;
  win_rate: number;
  profit_factor: number;
  net_r: number;
  avg_r: number;
}

export type CostMarket = 'spot' | 'futures_taker' | 'futures_maker' | 'cfd';

export interface BacktestReport {
  job_id?: string;
  strategy_id: string;
  strategy_name: string;
  pair: string;
  timeframe: string;
  start_date: string;
  end_date: string;
  initial_capital: number;
  risk_per_trade: number;

  total_trades: number;
  win_count: number;
  loss_count: number;
  expired_count: number;
  win_rate: number;
  profit_factor: number;
  avg_planned_rr: number;
  avg_actual_rr: number;
  r_capture_rate: number;

  max_drawdown: number;
  max_drawdown_r: number;
  sharpe_ratio: number;
  calmar_ratio: number;

  total_pnl_r: number;
  gross_pnl_r: number;
  total_cost_r: number;
  total_pnl_pct: number;
  final_capital: number;

  avg_max_favorable_r: number;
  avg_max_adverse_r: number;
  missed_r_per_trade: number;

  equity_curve: number[];
  monthly_pnl: Record<string, number>;
  session_stats: Record<string, BacktestBreakdownStat>;
  pair_stats: Record<string, BacktestBreakdownStat>;
  regime_stats: Record<string, BacktestBreakdownStat>;
  direction_stats: Record<string, BacktestBreakdownStat>;
  htf_bias_stats: Record<string, BacktestBreakdownStat>;

  trade_count?: number;

  expiry_candles: number;
  costs: {
    market: CostMarket;
    entry_fee_pct: number;
    exit_fee_pct: number;
    exit_slippage_pct: number;
    funding_pct_8h: number;
  };
  robustness: {
    in_sample: PeriodStats;
    out_of_sample: PeriodStats;
    walk_forward: PeriodStats[];
    monte_carlo: { runs: number; median_drawdown: number; p95_drawdown: number; loss_probability: number };
  };
  verdict: { passed: boolean; checks: GateCheck[] };
  /** Run with the strategy's own costs, so it counts for promotion. */
  official: boolean;
}

export interface BacktestJobStatus {
  job_id: string;
  status: 'running' | 'starting' | 'complete' | 'failed';
  percent: number;
  message: string;
  started_at?: string;
  error?: string;
}

export interface BacktestStartResponse {
  job_id: string;
  status: string;
}

export interface BacktestRunRequest {
  strategy_id: string;
  pair: string;
  start_date: string;
  end_date: string;
  initial_capital: number;
  risk_per_trade: number;
  market?: CostMarket;
}

/**
 * Per-pair backtest result. The UI keeps a map of pair → result so it can
 * render a comparison table after all jobs complete.
 */
export interface PairBacktestResult {
  pair: string;
  jobId: string;
  status: BacktestJobStatus['status'];
  percent: number;
  message: string;
  report: BacktestReport | null;
  trades: BacktestTrade[];
  error?: string;
}
