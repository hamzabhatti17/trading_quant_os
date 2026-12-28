import type { AuditEntry, AuditKind } from '@quant-os/shared-types';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';

import { config } from '../config';
import { db } from '../db/client';
import { auditLog } from '../db/schema';
import { logger } from '../utils/logger';

export interface AuditInput {
  kind: AuditKind;
  actor: string;
  message: string;
  pair?: string | null;
  strategy_id?: string | null;
  signal_id?: string | null;
  detail?: Record<string, unknown>;
}

/** Who made this request: the quant engine, or the signed-in user. */
export function actorOf(request: FastifyRequest): string {
  if (request.headers['x-internal-key'] === config.INTERNAL_API_KEY) return 'engine';
  return request.user?.email ?? 'unknown';
}

/** Add a line to the audit log. A failure is logged and never breaks the caller. */
export async function audit(entry: AuditInput): Promise<void> {
  try {
    await db.insert(auditLog).values(entry);
  } catch (err) {
    logger.error({ err, kind: entry.kind, message: entry.message }, 'Could not write the audit log');
  }
}

/** Whether an entry with this `detail.key` was written since `since`. */
export async function auditedSince(key: string, since: Date): Promise<boolean> {
  const rows = await db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(and(gte(auditLog.at, since), sql`${auditLog.detail}->>'key' = ${key}`))
    .limit(1);
  return rows.length > 0;
}

export async function listAudit(filter: { kind?: AuditKind; before?: number; limit: number }): Promise<AuditEntry[]> {
  const rows = await db
    .select()
    .from(auditLog)
    .where(and(
      filter.kind ? eq(auditLog.kind, filter.kind) : undefined,
      filter.before ? lt(auditLog.id, filter.before) : undefined
    ))
    .orderBy(desc(auditLog.id))
    .limit(filter.limit);
  return rows.map((r) => ({ ...r, at: r.at.toISOString(), detail: r.detail ?? null }));
}
