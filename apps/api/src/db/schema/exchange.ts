import { boolean, index, integer, jsonb, numeric, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

import type { ExchangeTradeState } from '@quant-os/shared-types';

import { signals } from './signals';

/** One row (id 1): the Binance testnet account. Keys are encrypted with SECRETS_KEY. */
export const exchangeAccount = pgTable('exchange_account', {
  id: integer('id').primaryKey(),
  key_enc: text('key_enc'),
  secret_enc: text('secret_enc'),
  key_hint: varchar('key_hint', { length: 8 }),
  enabled: boolean('enabled').notNull().default(false),
  /** Paper trades opened before this are never repeated. */
  enabled_at: timestamp('enabled_at', { withTimezone: true }),
  frozen_reason: text('frozen_reason'),
  strategy_ids: jsonb('strategy_ids').$type<string[]>().notNull().default([]),
});

/** Written before the entry order is sent, so an order can never exist without its row. */
export const exchangeTrades = pgTable('exchange_trades', {
  id: uuid('id').primaryKey().defaultRandom(),
  // One order per paper trade, whatever is retried or restarted.
  signal_id: uuid('signal_id').notNull().unique().references(() => signals.id, { onDelete: 'restrict' }),
  pair: varchar('pair', { length: 20 }).notNull(),
  direction: varchar('direction', { length: 5 }).$type<'long' | 'short'>().notNull(),
  state: varchar('state', { length: 10 }).$type<ExchangeTradeState>().notNull(),
  qty: numeric('qty'),
  leverage: integer('leverage'),
  limit_price: numeric('limit_price'),
  sl_price: numeric('sl_price').notNull(),
  tp_price: numeric('tp_price').notNull(),
  filled_qty: numeric('filled_qty'),
  entry_price: numeric('entry_price'),
  exit_price: numeric('exit_price'),
  exit_reason: varchar('exit_reason', { length: 200 }),
  /** Set to have the position closed at market. */
  close_reason: varchar('close_reason', { length: 200 }),
  close_tries: integer('close_tries').notNull().default(0),
  stop_on_exchange: boolean('stop_on_exchange').notNull().default(false),
  first_trade_id: varchar('first_trade_id', { length: 30 }),
  pnl: numeric('pnl'),
  note: text('note'),
  sent_at: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  filled_at: timestamp('filled_at', { withTimezone: true }),
  /** When the position was first seen gone. */
  flat_at: timestamp('flat_at', { withTimezone: true }),
  closed_at: timestamp('closed_at', { withTimezone: true }),
}, (table) => ({
  idxState: index('idx_exchange_trades_state').on(table.state),
}));
