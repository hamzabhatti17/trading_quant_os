import { pgTable, uuid, varchar, boolean, timestamp } from 'drizzle-orm/pg-core';

export const pushDevices = pgTable('push_devices', {
  id: uuid('id').primaryKey().defaultRandom(),
  push_token: varchar('push_token', { length: 200 }).notNull().unique(),
  platform: varchar('platform', { length: 10 }).notNull(), // 'ios' | 'android'
  app_version: varchar('app_version', { length: 20 }),
  is_active: boolean('is_active').notNull().default(true),
  registered_at: timestamp('registered_at', { withTimezone: true }).notNull().defaultNow(),
  last_seen_at: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
});
