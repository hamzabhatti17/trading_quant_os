export enum JobType {
  BACKTEST = 'BACKTEST',
  SCAN_SIGNALS = 'SCAN_SIGNALS',
  HEALTH_RECALC = 'HEALTH_RECALC',
  SIGNAL_EXPIRY = 'SIGNAL_EXPIRY',
  EXIT_VALIDATION = 'EXIT_VALIDATION',
  SKIP_VALIDATION = 'SKIP_VALIDATION',
  DATA_SYNC = 'DATA_SYNC',
}

export interface BacktestJobData {
  strategyId: string;
  pairs: string[];
  startDate: string;
  endDate: string;
  initialCapital: number;
}

export interface HealthRecalcJobData {
  strategyId: string;
}

export interface ExitValidationJobData {
  signalId: string;
  exitPrice: number;
  tpPrice: number;
}

export interface SkipValidationJobData {
  signalId: string;
  tpPrice: number;
}

export interface SignalExpiryJobData {
  signalId: string;
}

/** A single simulated trade from the Python backtest engine */
export interface BacktestTrade {
  pair: string;
  direction: string;
  entry_time: string;
  exit_time?: string | null;
  entry_price: number;
  sl_price: number;
  tp_price: number;
  close_price?: number | null;
  planned_rr: number;
  actual_rr?: number | null;
  outcome: string;
  pnl: number;
  pnl_r: number;
  session: string;
  market_regime: string;
  htf_bias: string;
  max_favorable_r?: number | null;
  max_adverse_r?: number | null;
  candles_in_trade?: number | null;
}

/** Configuration echoed back in the backtest report */
export interface BacktestConfig {
  strategy_id: string;
  pairs: string[];
  timeframes: string[];
  start_date: string;
  end_date: string;
  initial_capital: number;
  risk_per_trade: number;
  simulated_spread_pct: number;
  simulated_slippage_pct: number;
}

/** Breakdown stats keyed by category (session, regime, HTF bias, etc.) */
export interface BreakdownStats {
  [key: string]: {
    count: number;
    win_rate: number;
    avg_rr: number;
  };
}

/** Full backtest report returned by the Python quant engine */
export interface BacktestReport {
  strategy_id: string;
  strategy_name?: string;
  pair?: string;
  timeframe?: string;
  total_trades: number;
  win_count: number;
  loss_count: number;
  breakeven_count: number;
  expired_count?: number;
  total_pnl: number;
  total_pnl_pct: number;
  win_rate: number;
  profit_factor: number;
  sharpe_ratio: number;
  calmar_ratio: number;
  max_drawdown: number;
  avg_planned_rr: number;
  avg_actual_rr: number;
  r_capture_rate?: number;
  max_drawdown_r?: number;
  total_pnl_r?: number;
  final_capital?: number;
  avg_max_favorable_r?: number;
  avg_max_adverse_r?: number;
  missed_r_per_trade?: number;
  equity_curve: number[];
  monthly_pnl?: Record<string, number>;
  session_stats?: BreakdownStats;
  regime_stats?: BreakdownStats;
  htf_bias_stats?: BreakdownStats;
  pair_stats?: BreakdownStats;
  direction_stats?: BreakdownStats;
  trades: BacktestTrade[];
  config: BacktestConfig;
}

/** Response from POST /backtest/run */
export interface BacktestRunResponse {
  job_id: string;
}

/** Response from GET /backtest/:jobId */
export interface BacktestStatusResponse {
  job_id: string;
  status: string;
  report?: BacktestReport;
}
