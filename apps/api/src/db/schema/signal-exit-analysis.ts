import { pgTable, uuid, numeric, boolean, integer, varchar, text, timestamp } from 'drizzle-orm/pg-core';

import { signals } from './signals';

export const signalExitAnalysis = pgTable('signal_exit_analysis', {
  id: uuid('id').primaryKey().defaultRandom(),
  signal_id: uuid('signal_id').notNull().references(() => signals.id, { onDelete: 'cascade' }),
  exit_price: numeric('exit_price', { precision: 20, scale: 8 }).notNull(),
  exit_r: numeric('exit_r', { precision: 10, scale: 4 }).notNull(),
  tp_r: numeric('tp_r', { precision: 10, scale: 4 }).notNull(),
  max_r_after_exit: numeric('max_r_after_exit', { precision: 10, scale: 4 }),
  price_hit_tp_after: boolean('price_hit_tp_after'),
  time_to_tp_after_exit: integer('time_to_tp_after_exit'), // in minutes
  exit_zone_type: varchar('exit_zone_type', { length: 50 }),
  exit_correct: boolean('exit_correct'),
  validation_method: varchar('validation_method', { length: 50 }), // 'price_reversed' | 'price_hit_tp' | 'manual'
  ai_analysis: text('ai_analysis'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});
