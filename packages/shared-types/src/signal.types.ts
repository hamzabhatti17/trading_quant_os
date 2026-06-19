import { AssetClass } from './strategy.types';

export enum SignalStatus {
  Generated = 'Generated',
  AIAnalyzed = 'AIAnalyzed',
  PendingReview = 'PendingReview',
  Approved = 'Approved',
  Rejected = 'Rejected',
  NotTakenMissed = 'NotTakenMissed',
  NotTakenSkipped = 'NotTakenSkipped',
  Executed = 'Executed',
  ClosedWin = 'ClosedWin',
  ClosedLoss = 'ClosedLoss',
  ClosedEarlyExit = 'ClosedEarlyExit',
  ClosedBreakeven = 'ClosedBreakeven',
  Expired = 'Expired',
}

export enum SignalType {
  backtest = 'backtest',
  paper = 'paper',
  live = 'live',
}

export enum SignalOutcome {
  win = 'win',
  loss = 'loss',
  breakeven = 'breakeven',
  early_exit = 'early_exit',
  expired = 'expired',
  not_taken = 'not_taken',
}

export enum EarlyExitReason {
  rejection_zone = 'rejection_zone',
  structure_break = 'structure_break',
  news = 'news',
  discretion = 'discretion',
  other = 'other',
}

export enum NotTakenReason {
  missed = 'missed',
  chose_skip = 'chose_skip',
  invalid_on_review = 'invalid_on_review',
}

export interface Signal {
  id: string;
  strategy_id: string;
  strategy_version: number;
  asset_class: AssetClass;
  pair: string;
  type: SignalType;
  status: SignalStatus;
  direction: 'long' | 'short';
  entry_price: number;
  sl_price: number;
  tp_price: number;
  planned_rr: number;
  actual_rr?: number | null;
  early_exit_price?: number | null;
  early_exit_reason?: EarlyExitReason | null;
  early_exit_zone_type?: string | null;
  max_favorable_r?: number | null;
  max_adverse_r?: number | null;
  exit_validated?: boolean | null;
  exit_validation_reason?: string | null;
  not_taken_reason?: NotTakenReason | null;
  skip_validated?: boolean | null;
  expiry_minutes: number;
  expired_at?: string | null;
  session: string;
  asset_class_spread?: number | null;
  market_regime?: string | null;
  htf_bias?: string | null;
  news_impact_level?: string | null;
  ai_confidence?: number | null;
  ai_market_summary?: string | null;
  ai_exit_analysis?: string | null;
  human_notes?: string | null;
  outcome?: SignalOutcome | null;
  actual_pnl?: number | null;
  triggered_at: string;
  executed_at?: string | null;
  closed_at?: string | null;
  close_price?: number | null;
}

export type CreateSignalInput = Omit<Signal, 'id' | 'triggered_at'>;

export interface UpdateSignalStatusInput {
  status: SignalStatus;
  human_notes?: string;
}
