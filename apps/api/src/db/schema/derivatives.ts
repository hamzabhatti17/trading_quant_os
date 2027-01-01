import { doublePrecision, index, integer, pgTable, primaryKey, real, smallint, timestamp, varchar } from 'drizzle-orm/pg-core';

/**
 * Binance USDT perpetuals: mark and index price, funding, open interest and
 * liquidations of every tradable pair. Written only by the quant engine
 * (apps/quant/data/derivatives_stream.py); nothing is invented for a gap.
 *
 * A minute row holds what was seen during [time, time + 1 minute), so it is
 * known only at time + 1 minute. Backtests must read it from then on.
 */
export const derivatives1m = pgTable('derivatives_1m', {
  time: timestamp('time', { withTimezone: true }).notNull(),
  pair: varchar('pair', { length: 20 }).notNull(),
  // As they stood at the last update of the minute.
  mark_price: doublePrecision('mark_price'),
  index_price: doublePrecision('index_price'),
  // The rate that will be paid at next_funding_at, as known then (fraction: 0.0001 = 0.01 %).
  funding_rate: real('funding_rate'),
  next_funding_at: timestamp('next_funding_at', { withTimezone: true }),
  // Seconds of this minute with a mark price update; 0 for rows that hold only open interest.
  mark_seconds: smallint('mark_seconds').notNull(),
  // Contracts open (in the base coin), the last value read during the minute.
  open_interest: doublePrecision('open_interest'),
  // Forced closes: a long is closed by a sell, a short by a buy. Quantity in the base coin.
  liq_long_qty: doublePrecision('liq_long_qty').notNull(),
  liq_short_qty: doublePrecision('liq_short_qty').notNull(),
  liq_long_usd: doublePrecision('liq_long_usd').notNull(),
  liq_short_usd: doublePrecision('liq_short_usd').notNull(),
  liq_count: integer('liq_count').notNull(),
}, (table) => ({
  pk: primaryKey({ columns: [table.pair, table.time] }),
}));

/** Funding as it was settled, one row per payment (every 8 hours, or more often for some coins). */
export const fundingRates = pgTable('funding_rates', {
  time: timestamp('time', { withTimezone: true }).notNull(),
  pair: varchar('pair', { length: 20 }).notNull(),
  rate: real('rate').notNull(),
  mark_price: doublePrecision('mark_price'),
}, (table) => ({
  pk: primaryKey({ columns: [table.pair, table.time] }),
}));

/**
 * Every forced close Binance reports. Binance sends at most one per coin per second,
 * so in a cascade some are missing; the totals are a floor, not the full amount.
 */
export const liquidations = pgTable('liquidations', {
  time: timestamp('time', { withTimezone: true }).notNull(),
  pair: varchar('pair', { length: 20 }).notNull(),
  // 'long' when a long position was closed (the exchange sold), 'short' otherwise.
  side: varchar('side', { length: 5 }).notNull(),
  price: doublePrecision('price').notNull(),
  qty: doublePrecision('qty').notNull(),
  usd: real('usd').notNull(),
}, (table) => ({
  pk: primaryKey({ columns: [table.pair, table.time, table.side, table.price] }),
  byTime: index('liquidations_time_idx').on(table.time),
}));
