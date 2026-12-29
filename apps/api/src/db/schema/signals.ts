import { index, pgTable, uuid, varchar, integer, numeric, boolean, timestamp, text } from 'drizzle-orm/pg-core';
import { sql, desc } from 'drizzle-orm';

import { backtestRuns } from './backtest-runs';
import { assetClassEnum, signalTypeEnum, signalStatusEnum, signalOutcomeEnum } from './enums';
import { strategies } from './strategies';

export const signals = pgTable('signals', {
  id: uuid('id').primaryKey().defaultRandom(),
  strategy_id: uuid('strategy_id').notNull().references(() => strategies.id, { onDelete: 'restrict' }),
  strategy_version: integer('strategy_version').notNull(),
  asset_class: assetClassEnum('asset_class').notNull(),
  pair: varchar('pair', { length: 20 }).notNull(),
  type: signalTypeEnum('type').notNull(),
  status: signalStatusEnum('status').notNull().default('generated'),
  entry_price: numeric('entry_price', { precision: 20, scale: 8 }).notNull(),
  sl_price: numeric('sl_price', { precision: 20, scale: 8 }).notNull(),
  tp_price: numeric('tp_price', { precision: 20, scale: 8 }).notNull(),
  planned_rr: numeric('planned_rr', { precision: 10, scale: 4 }).notNull(),
  actual_rr: numeric('actual_rr', { precision: 10, scale: 4 }),
  early_exit_price: numeric('early_exit_price', { precision: 20, scale: 8 }),
  early_exit_reason: varchar('early_exit_reason', { length: 50 }),
  early_exit_zone_type: varchar('early_exit_zone_type', { length: 50 }),
  max_favorable_r: numeric('max_favorable_r', { precision: 10, scale: 4 }),
  max_adverse_r: numeric('max_adverse_r', { precision: 10, scale: 4 }),
  exit_validated: boolean('exit_validated'),
  exit_validation_reason: text('exit_validation_reason'),
  not_taken_reason: varchar('not_taken_reason', { length: 50 }),
  skip_validated: boolean('skip_validated'),
  expiry_minutes: integer('expiry_minutes').notNull().default(240),
  expired_at: timestamp('expired_at', { withTimezone: true }),
  session: varchar('session', { length: 20 }).notNull(),
  asset_class_spread: numeric('asset_class_spread', { precision: 10, scale: 6 }),
  market_regime: varchar('market_regime', { length: 30 }),
  htf_bias: varchar('htf_bias', { length: 20 }),
  news_impact_level: varchar('news_impact_level', { length: 20 }),
  ai_confidence: numeric('ai_confidence', { precision: 5, scale: 2 }),
  ai_market_summary: text('ai_market_summary'),
  ai_exit_analysis: text('ai_exit_analysis'),
  human_notes: text('human_notes'),
  outcome: signalOutcomeEnum('outcome'),
  // Share of the capital risked, in percent, fixed when the trade was accepted.
  risk_pct: numeric('risk_pct', { precision: 6, scale: 3 }),
  actual_pnl: numeric('actual_pnl', { precision: 20, scale: 8 }),
  triggered_at: timestamp('triggered_at', { withTimezone: true }).notNull().defaultNow(),
  executed_at: timestamp('executed_at', { withTimezone: true }),
  closed_at: timestamp('closed_at', { withTimezone: true }),
  // Set on trades the backtester wrote; empty on paper, live and hand-entered signals.
  backtest_run_id: uuid('backtest_run_id').references(() => backtestRuns.id, { onDelete: 'cascade' })
}, (table) => {
  return {
    idxSignalsStrategyId: index('idx_signals_strategy_id').on(table.strategy_id),
    idxSignalsStatus: index('idx_signals_status').on(table.status),
    idxSignalsPair: index('idx_signals_pair').on(table.pair),
    idxSignalsOutcome: index('idx_signals_outcome').on(table.outcome),
    idxSignalsTriggeredAt: index('idx_signals_triggered_at').on(table.triggered_at),
    
    // Performance Optimizations (STEP 50)
    idxSignalsStrategySession: index('idx_signals_strategy_session').on(table.strategy_id, table.session),
    idxSignalsClosedAt: index('idx_signals_closed_at').on(table.closed_at).where(sql`closed_at IS NOT NULL`),
    idxSignalsTypeOutcome: index('idx_signals_type_outcome').on(table.type, table.outcome).where(sql`outcome IS NOT NULL`),
    idxSignalsBacktestRun: index('idx_signals_backtest_run').on(table.backtest_run_id).where(sql`backtest_run_id IS NOT NULL`),
    idxSignalsExpiry: index('idx_signals_expiry').on(table.triggered_at, table.expiry_minutes).where(sql`status IN ('generated','ai_analyzed','pending_review')`)
  };
});
