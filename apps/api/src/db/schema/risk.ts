import { bigserial, boolean, index, integer, jsonb, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

import type { AuditKind, RiskLimits } from '@quant-os/shared-types';

/** Per strategy: whether its new trades are blocked, and since when its losses count. */
export type StrategyRiskState = Record<string, { paused: boolean; reason: string | null; at: string }>;

/** One row (id 1): the limits, the kill switch and where alerts go. */
export const riskState = pgTable('risk_state', {
  id: integer('id').primaryKey(),
  // Only values that differ from the defaults need to be here.
  limits: jsonb('limits').$type<Partial<RiskLimits>>().notNull().default({}),
  halted: boolean('halted').notNull().default(false),
  halt_reason: text('halt_reason'),
  halted_at: timestamp('halted_at', { withTimezone: true }),
  halted_by: varchar('halted_by', { length: 255 }),
  // Weekly loss and drawdown are measured from here after an admin resumes trading.
  resumed_at: timestamp('resumed_at', { withTimezone: true }),
  strategies: jsonb('strategies').$type<StrategyRiskState>().notNull().default({}),
  telegram_chat_id: varchar('telegram_chat_id', { length: 64 }),
  telegram_chat_name: varchar('telegram_chat_name', { length: 255 }),
});

/** What happened and who did it. Rows are only ever added. */
export const auditLog = pgTable('audit_log', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  kind: varchar('kind', { length: 20 }).$type<AuditKind>().notNull(),
  actor: varchar('actor', { length: 255 }).notNull(),
  message: text('message').notNull(),
  pair: varchar('pair', { length: 20 }),
  strategy_id: uuid('strategy_id'),
  signal_id: uuid('signal_id'),
  detail: jsonb('detail').$type<Record<string, unknown>>(),
}, (table) => ({
  idxAuditAt: index('idx_audit_log_at').on(table.at),
}));
