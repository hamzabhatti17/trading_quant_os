import { boolean, date, doublePrecision, jsonb, pgTable, primaryKey, timestamp, varchar } from 'drizzle-orm/pg-core';

import type { PortfolioTrade } from '@quant-os/shared-types';

/** Signed quantity, price at the last run, and what the position earned since it was opened. */
export type StoredPosition = { qty: number; price: number; pnl: number };

/** Paper trading of the quant portfolio: one row a day, written only by the quant engine. Amounts are in USDT. */
export const portfolioDays = pgTable('portfolio_days', {
  strategy: varchar('strategy', { length: 20 }).notNull(),
  day: date('day').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull(),
  // After the costs of this day.
  equity: doublePrecision('equity').notNull(),
  price_pnl: doublePrecision('price_pnl').notNull(),
  funding_pnl: doublePrecision('funding_pnl').notNull(),
  costs: doublePrecision('costs').notNull(),
  turnover: doublePrecision('turnover').notNull(),
  positions: jsonb('positions').$type<Record<string, StoredPosition>>().notNull(),
  trades: jsonb('trades').$type<PortfolioTrade[]>().notNull(),
  // The kill switch was on: positions could only get smaller.
  halted: boolean('halted').notNull(),
}, (table) => ({
  pk: primaryKey({ columns: [table.strategy, table.day] }),
}));
