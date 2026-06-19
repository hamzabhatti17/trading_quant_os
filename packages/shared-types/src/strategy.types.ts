export enum StrategyStatus {
  Draft = 'Draft',
  HistoricalPassed = 'HistoricalPassed',
  ForwardTesting = 'ForwardTesting',
  LiveApproved = 'LiveApproved',
  Active = 'Active',
  Degrading = 'Degrading',
  UnderReview = 'UnderReview',
  Retired = 'Retired',
}

export enum AssetClass {
  crypto = 'crypto',
  forex = 'forex',
  gold = 'gold',
  stock = 'stock',
}

export interface StrategyHealthSummary {
  id: string;
  strategy_id: string;
  health_score: number;
  win_rate: number;
  r_capture_rate: number;
  calculated_at: string;
  is_degrading: boolean;
}

export interface Strategy {
  id: string;
  name: string;
  description: string;
  version: number;
  status: StrategyStatus;
  rules_json: Record<string, unknown>;
  asset_classes: AssetClass[];
  supported_pairs: string[];
  sessions: string[];
  min_rr_to_generate: number;
  preferred_rr: number;
  signal_expiry_minutes: number;
  min_winrate: number;
  min_profit_factor: number;
  max_drawdown: number;
  early_exit_allowed: boolean;
  r_capture_threshold: number;
  parent_id?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  // Enriched fields returned by GET /strategies list endpoint
  health?: StrategyHealthSummary;
  last_signal_at?: string | null;
}

export type CreateStrategyInput = Omit<Strategy, 'id' | 'created_at' | 'updated_at' | 'version'>;

export type UpdateStrategyInput = Partial<CreateStrategyInput>;
