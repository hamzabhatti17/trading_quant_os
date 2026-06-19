import { index, pgTable, uuid, integer, numeric, boolean, timestamp, varchar } from 'drizzle-orm/pg-core';
import { desc } from 'drizzle-orm';

import { strategies } from './strategies';

export const strategyHealth = pgTable('strategy_health', {
  id: uuid('id').primaryKey().defaultRandom(),
  strategy_id: uuid('strategy_id').notNull().references(() => strategies.id, { onDelete: 'cascade' }),
  calculated_at: timestamp('calculated_at', { withTimezone: true }).notNull().defaultNow(),
  total_signals: integer('total_signals').notNull().default(0),
  win_rate: numeric('win_rate', { precision: 10, scale: 4 }).default('0.0000'),
  profit_factor: numeric('profit_factor', { precision: 10, scale: 4 }).default('0.0000'),
  max_drawdown: numeric('max_drawdown', { precision: 10, scale: 4 }).default('0.0000'),
  avg_rr: numeric('avg_rr', { precision: 10, scale: 4 }).default('0.0000'),
  backtest_wr: numeric('backtest_wr', { precision: 10, scale: 4 }).default('0.0000'),
  live_wr: numeric('live_wr', { precision: 10, scale: 4 }).default('0.0000'),
  deviation: numeric('deviation', { precision: 10, scale: 4 }).default('0.0000'),
  health_score: numeric('health_score', { precision: 5, scale: 2 }).default('0.00'),
  is_degrading: boolean('is_degrading').notNull().default(false),
  market_regime: varchar('market_regime', { length: 30 }),
  avg_planned_rr: numeric('avg_planned_rr', { precision: 10, scale: 4 }).default('0.0000'),
  avg_actual_rr: numeric('avg_actual_rr', { precision: 10, scale: 4 }).default('0.0000'),
  r_capture_rate: numeric('r_capture_rate', { precision: 10, scale: 4 }).default('0.0000'),
  early_exit_count: integer('early_exit_count').default(0),
  early_exit_accuracy: numeric('early_exit_accuracy', { precision: 10, scale: 4 }).default('0.0000'),
  skip_count: integer('skip_count').default(0),
  skip_accuracy: numeric('skip_accuracy', { precision: 10, scale: 4 }).default('0.0000'),
  expired_count: integer('expired_count').default(0),
  expired_tp_hit_rate: numeric('expired_tp_hit_rate', { precision: 10, scale: 4 }).default('0.0000'),
  avg_max_favorable_r: numeric('avg_max_favorable_r', { precision: 10, scale: 4 }).default('0.0000'),
  missed_r_per_trade: numeric('missed_r_per_trade', { precision: 10, scale: 4 }).default('0.0000')
}, (table) => {
  return {
    idxStrategyHealthStrategyCalculated: index('idx_strategy_health_strategy_calc').on(
      table.strategy_id,
      table.calculated_at
    )
  };
});
