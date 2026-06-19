import { index, pgTable, uuid, varchar, text, integer, boolean, timestamp } from 'drizzle-orm/pg-core';

import { strategies } from './strategies';

export const aiInsights = pgTable('ai_insights', {
  id: uuid('id').primaryKey().defaultRandom(),
  strategy_id: uuid('strategy_id').notNull().references(() => strategies.id, { onDelete: 'cascade' }),
  category: varchar('category', { length: 30 }).notNull(),
  severity: varchar('severity', { length: 20 }).notNull(),
  title: varchar('title', { length: 255 }).notNull(),
  detail: text('detail').notNull(),
  data_points: integer('data_points').notNull().default(0),
  action_recommended: text('action_recommended'),
  is_dismissed: boolean('is_dismissed').notNull().default(false),
  dismissed_at: timestamp('dismissed_at', { withTimezone: true }),
  generated_at: timestamp('generated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => {
  return {
    idxAiInsightsStrategyGenerated: index('idx_ai_insights_strategy_generated').on(
      table.strategy_id,
      table.generated_at
    ),
    idxAiInsightsDismissedSeverity: index('idx_ai_insights_dismissed_severity').on(
      table.is_dismissed,
      table.severity
    ),
  };
});

export type AIInsightRecord = typeof aiInsights.$inferSelect;
export type NewAIInsightRecord = typeof aiInsights.$inferInsert;
