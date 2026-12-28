import { boolean, index, integer, jsonb, numeric, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

import { strategies } from './strategies';

/** Finished backtests, written only by the quant engine. The promotion gate reads them. */
export const backtestRuns = pgTable('backtest_runs', {
  id: uuid('id').primaryKey(),
  strategy_id: uuid('strategy_id').notNull().references(() => strategies.id, { onDelete: 'restrict' }),
  pair: varchar('pair', { length: 20 }).notNull(),
  // Identifies the exact rules and limits that were tested.
  settings_hash: varchar('settings_hash', { length: 64 }).notNull(),
  // Run with the strategy's own costs; only these count for promotion.
  official: boolean('official').notNull(),
  passed: boolean('passed').notNull(),
  total_trades: integer('total_trades').notNull(),
  win_rate: numeric('win_rate', { precision: 10, scale: 4 }).notNull(),
  report: jsonb('report').notNull(),
  trades: jsonb('trades').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  idxBacktestRunsStrategy: index('idx_backtest_runs_strategy').on(table.strategy_id, table.pair, table.created_at),
}));
