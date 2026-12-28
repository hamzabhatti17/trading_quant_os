import { doublePrecision, integer, pgTable, primaryKey, real, smallint, timestamp, varchar } from 'drizzle-orm/pg-core';

/**
 * What the order book and the trades looked like, written only by the quant
 * engine. The raw book is not stored. Sizes are in the base coin (BTC for BTCUSDT).
 * Book columns are empty for a second in which the book was not known.
 */
const columns = () => ({
  time: timestamp('time', { withTimezone: true }).notNull(),
  pair: varchar('pair', { length: 20 }).notNull(),
  mid: doublePrecision('mid'),
  // Fraction of price: 0.0001 = 0.01 %.
  spread_pct: real('spread_pct'),
  // Resting orders within 0.1 % and within 1 % of the mid price.
  bid_depth: real('bid_depth'),
  ask_depth: real('ask_depth'),
  bid_depth_1pct: real('bid_depth_1pct'),
  ask_depth_1pct: real('ask_depth_1pct'),
  // The largest price zone within 1 %, only when it stands out from the others.
  bid_wall_price: doublePrecision('bid_wall_price'),
  bid_wall_size: real('bid_wall_size'),
  ask_wall_price: doublePrecision('ask_wall_price'),
  ask_wall_size: real('ask_wall_size'),
  // Volume by the side that crossed the spread; delta = buy - sell.
  buy_volume: doublePrecision('buy_volume').notNull(),
  sell_volume: doublePrecision('sell_volume').notNull(),
  trades: integer('trades').notNull(),
});

/** One row per second, deleted after ORDER_FLOW_KEEP_DAYS. */
export const orderFlow1s = pgTable('order_flow_1s', columns(), (table) => ({
  pk: primaryKey({ columns: [table.pair, table.time] }),
}));

/** One row per minute, averaged from the seconds and kept. */
export const orderFlow1m = pgTable('order_flow_1m', {
  ...columns(),
  // Seconds of this minute in which the book was known.
  seconds: smallint('seconds').notNull(),
}, (table) => ({
  pk: primaryKey({ columns: [table.pair, table.time] }),
}));
