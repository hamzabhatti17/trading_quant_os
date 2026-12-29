import { bigint, boolean, index, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

import { userRoleEnum } from './enums';

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 100 }).notNull(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  password_hash: varchar('password_hash', { length: 255 }).notNull(),
  role: userRoleEnum('role').notNull().default('viewer'),
  is_active: boolean('is_active').notNull().default(true),
  // Two-step login: secret encrypted with SECRETS_KEY, active once a first code was confirmed.
  totp_secret_enc: text('totp_secret_enc'),
  totp_enabled: boolean('totp_enabled').notNull().default(false),
  /** Time step of the last accepted code: each code works once. */
  totp_last_step: bigint('totp_last_step', { mode: 'number' }),
  last_login_at: timestamp('last_login_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
}, (table) => ({
  idxUsersEmail: index('idx_users_email').on(table.email)
}));
