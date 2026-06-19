import { index, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

import { users } from './users';

export const userSessions = pgTable('user_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  user_id: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  refresh_token_hash: varchar('refresh_token_hash', { length: 255 }).notNull().unique(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  ip_address: varchar('ip_address', { length: 50 }),
  user_agent: varchar('user_agent', { length: 255 })
}, (table) => ({
  idxSessionsUserId: index('idx_sessions_user_id').on(table.user_id),
  idxSessionsRefreshToken: index('idx_sessions_refresh_token').on(table.refresh_token_hash)
}));
