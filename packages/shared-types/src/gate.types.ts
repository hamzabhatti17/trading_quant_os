/** One requirement of the promotion gate, with the measured value and its limit. */
export interface GateCheck {
  key: string;
  label: string;
  passed: boolean;
  value: string;
  limit: string;
}

/** Newest backtest of the strategy's current settings on one of its pairs. */
export interface BacktestGatePair {
  pair: string;
  run_id: string | null;
  tested_at: string | null;
  passed: boolean;
  checks: GateCheck[];
}

/** What a strategy has proven so far (GET /strategies/:id/gate). */
export interface StrategyGate {
  backtest: { passed: boolean; pairs: BacktestGatePair[] };
  paper: {
    passed: boolean;
    checks: GateCheck[];
    closed_trades: number;
    win_rate: number;
    profit_factor: number;
    net_r: number;
    backtest_win_rate: number;
  };
}
