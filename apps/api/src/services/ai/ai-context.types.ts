// ─── Signal Analysis ─────────────────────────────────────────────────────────

export interface SignalAnalysisContext {
  strategy: {
    name: string;
    version: number;
    sessions: string[];
    rules_summary: string;
    backtest_wr: number;
    backtest_pf: number;
  };
  signal: {
    pair: string;
    asset_class: string;
    entry_price: number;
    sl_price: number;
    tp_price: number;
    planned_rr: number;
    session: string;
  };
  market: {
    current_price: number;
    market_regime: string;
    htf_bias: string;
    news_impact_level: string;
    atr: number | null;
  };
  health: {
    recent_wr: number;
    recent_pf: number;
    deviation_from_bt: number;
    r_capture_rate: number;
  };
  /**
   * Live news around the signal. `safe: false` means a high-impact release is
   * on top of the trade; the reviewer must weigh this in its confidence.
   */
  news?: {
    level: string;
    safe: boolean;
    verdict: string;
    scheduled_events: Array<{ title: string; currency: string; time: string; impact: string }>;
    recent_headlines: string[];
  };
  /** Last 10 signals for this strategy */
  history: Array<{
    outcome: string;
    actual_rr: number | null;
    session: string;
    pair: string;
  }>;
}

export interface SignalAnalysisResult {
  /** 0–100 confidence score */
  confidence: number;
  /** 2–3 sentence natural language analysis */
  summary: string;
  risk_factors: string[];
  supporting_factors: string[];
  recommendation: 'take' | 'skip' | 'wait';
  reasoning: string;
}

// ─── Early Exit Analysis ──────────────────────────────────────────────────────

export interface EarlyExitContext {
  signal: {
    pair: string;
    entry_price: number;
    sl_price: number;
    tp_price: number;
    planned_rr: number;
    exit_price: number;
    exit_r: number;
  };
  exit_reason: string;
  exit_zone_type: string;
  max_r_after_exit: number | null;
  price_hit_tp_after: boolean | null;
  session: string;
  /** Last 5 similar early exits for this strategy/pair */
  similar_exits: Array<{
    exit_r: number;
    was_correct: boolean;
    zone_type: string;
  }>;
}

export interface EarlyExitAnalysisResult {
  exit_quality: 'excellent' | 'good' | 'neutral' | 'poor' | 'mistake';
  /** 1–2 sentence key takeaway */
  lesson: string;
  /** If a similar pattern was found in history */
  pattern_match: string | null;
  full_analysis: string;
}

// ─── Insights ─────────────────────────────────────────────────────────────────

export interface InsightsContext {
  strategy_id: string;
  period_days: number;
  signals_summary: {
    total: number;
    wins: number;
    losses: number;
    early_exits: number;
    skips: number;
    expires: number;
    avg_planned_rr: number;
    avg_actual_rr: number;
    r_capture_rate: number;
    session_breakdown: Record<string, { count: number; win_rate: number }>;
    pair_breakdown: Record<string, { count: number; win_rate: number; avg_rr: number }>;
    early_exit_accuracy: number;
    skip_accuracy: number;
    expired_tp_hit_rate: number;
  };
}

export interface AIInsight {
  category: 'session' | 'pair' | 'r_factor' | 'exit_pattern' | 'skip_pattern' | 'timing' | 'general';
  severity: 'positive' | 'neutral' | 'warning' | 'critical';
  title: string;
  detail: string;
  /** Sample size backing this insight */
  data_points: number;
  action_recommended: string | null;
}
