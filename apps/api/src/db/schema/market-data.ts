import { pgTable, timestamp, varchar, numeric, primaryKey, index } from 'drizzle-orm/pg-core';

// Run after migration: SELECT create_hypertable('market_data', 'time', if_not_exists => TRUE);
export const marketData = pgTable('market_data', {
  time: timestamp('time', { withTimezone: true }).notNull(),
  pair: varchar('pair', { length: 20 }).notNull(),
  timeframe: varchar('timeframe', { length: 5 }).notNull(),
  open: numeric('open', { precision: 20, scale: 8 }).notNull(),
  high: numeric('high', { precision: 20, scale: 8 }).notNull(),
  low: numeric('low', { precision: 20, scale: 8 }).notNull(),
  close: numeric('close', { precision: 20, scale: 8 }).notNull(),
  volume: numeric('volume', { precision: 30, scale: 8 }).notNull(),
  // Part of the volume bought at market. Binance only; empty for other sources.
  taker_buy_volume: numeric('taker_buy_volume', { precision: 30, scale: 8 }),
}, (table) => {
  return {
    pk: primaryKey({ columns: [table.time, table.pair, table.timeframe] }),
    idxMarketDataPairTfTime: index('idx_market_data_pair_tf_time').on(
      table.pair,
      table.timeframe,
      table.time
    )
  };
});
