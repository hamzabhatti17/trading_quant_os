import { pgEnum } from 'drizzle-orm/pg-core';

export const userRoleEnum = pgEnum('user_role', ['admin', 'editor', 'viewer']);

export const strategyStatusEnum = pgEnum('strategy_status', [
  'draft',
  'historical_passed',
  'forward_testing',
  'live_approved',
  'active',
  'degrading',
  'under_review',
  'retired'
]);

export const assetClassEnum = pgEnum('asset_class', [
  'crypto',
  'forex',
  'gold',
  'stock'
]);

export const signalStatusEnum = pgEnum('signal_status', [
  'generated',
  'ai_analyzed',
  'pending_review',
  'approved',
  'rejected',
  'not_taken_missed',
  'not_taken_skipped',
  'executed',
  'closed_win',
  'closed_loss',
  'closed_early_exit',
  'closed_breakeven',
  'expired'
]);

export const signalTypeEnum = pgEnum('signal_type', [
  'backtest',
  'paper',
  'live'
]);

export const signalOutcomeEnum = pgEnum('signal_outcome', [
  'win',
  'loss',
  'breakeven',
  'early_exit',
  'expired',
  'not_taken'
]);
