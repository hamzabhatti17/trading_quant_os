import { pgTable, uuid, varchar, text, integer, numeric, boolean, timestamp, jsonb, AnyPgColumn } from 'drizzle-orm/pg-core';

import { strategyStatusEnum } from './enums';

export const strategies = pgTable('strategies', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
  version: integer('version').notNull().default(1),
  status: strategyStatusEnum('status').notNull().default('draft'),
  rules_json: jsonb('rules_json').notNull(),
  asset_classes: text('asset_classes').array().notNull(),
  supported_pairs: text('supported_pairs').array().notNull(),
  sessions: text('sessions').array(),
  min_rr_to_generate: numeric('min_rr_to_generate', { precision: 10, scale: 4 }).notNull().default('2.0000'),
  preferred_rr: numeric('preferred_rr', { precision: 10, scale: 4 }).notNull().default('3.0000'),
  signal_expiry_minutes: integer('signal_expiry_minutes').notNull().default(240),
  min_winrate: numeric('min_winrate', { precision: 10, scale: 4 }).notNull().default('0.4500'),
  min_profit_factor: numeric('min_profit_factor', { precision: 10, scale: 4 }).notNull().default('1.4000'),
  max_drawdown: numeric('max_drawdown', { precision: 10, scale: 4 }).notNull().default('0.2000'),
  early_exit_allowed: boolean('early_exit_allowed').notNull().default(true),
  r_capture_threshold: numeric('r_capture_threshold', { precision: 10, scale: 4 }).notNull().default('0.6500'),
  parent_id: uuid('parent_id').references((): AnyPgColumn => strategies.id, { onDelete: 'restrict' }),
  notes: text('notes'),
  deleted_at: timestamp('deleted_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});
