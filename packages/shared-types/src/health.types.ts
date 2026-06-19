export interface StrategyHealthMetrics {
  id: string;
  strategy_id: string;
  calculated_at: string;
  total_signals: number;
  win_rate: number;
  profit_factor: number;
  max_drawdown: number;
  avg_rr: number;
  backtest_wr: number;
  live_wr: number;
  deviation: number;
  health_score: number;
  is_degrading: boolean;
  market_regime?: string | null;
  avg_planned_rr: number;
  avg_actual_rr: number;
  r_capture_rate: number;
  early_exit_count: number;
  early_exit_accuracy: number;
  skip_count: number;
  skip_accuracy: number;
  expired_count: number;
  expired_tp_hit_rate: number;
  avg_max_favorable_r: number;
  missed_r_per_trade: number;
}

export interface SignalExitAnalysis {
  id: string;
  signal_id: string;
  exit_price: number;
  exit_r: number;
  tp_r: number;
  max_r_after_exit: number;
  price_hit_tp_after: boolean;
  time_to_tp_after_exit?: number | null;
  exit_zone_type: string;
  exit_correct: boolean;
  validation_method: string;
  ai_analysis?: string | null;
  created_at: string;
}
