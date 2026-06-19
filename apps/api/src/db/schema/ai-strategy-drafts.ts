import { pgTable, uuid, varchar, text, numeric, boolean, timestamp, jsonb, AnyPgColumn } from 'drizzle-orm/pg-core';

import { strategies } from './strategies';

export const aiStrategyDrafts = pgTable('ai_strategy_drafts', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 255 }).notNull(),
  hypothesis: text('hypothesis').notNull(),
  entry_conditions: text('entry_conditions').array().notNull(),
  exit_conditions: text('exit_conditions').array().notNull(),
  session_recommendation: text('session_recommendation').array().notNull(),
  pair_recommendation: text('pair_recommendation').array().notNull(),
  expected_rr: numeric('expected_rr', { precision: 10, scale: 4 }).notNull(),
  confidence_in_hypothesis: numeric('confidence_in_hypothesis', { precision: 5, scale: 2 }).notNull(),
  reasoning: text('reasoning').notNull(),
  warnings: text('warnings').array().notNull(),
  rules_json_draft: jsonb('rules_json_draft').notNull(),
  inspiration_type: varchar('inspiration_type', { length: 50 }).notNull(),
  source_strategy_id: uuid('source_strategy_id').references((): AnyPgColumn => strategies.id, { onDelete: 'set null' }),
  is_approved: boolean('is_approved').notNull().default(false),
  is_rejected: boolean('is_rejected').notNull().default(false),
  rejection_reason: text('rejection_reason'),
  generated_strategy_id: uuid('generated_strategy_id').references((): AnyPgColumn => strategies.id, { onDelete: 'set null' }),
  generated_at: timestamp('generated_at', { withTimezone: true }).notNull().defaultNow(),
  reviewed_at: timestamp('reviewed_at', { withTimezone: true })
});

export type StrategyDraft = typeof aiStrategyDrafts.$inferSelect;
export type NewStrategyDraft = typeof aiStrategyDrafts.$inferInsert;
