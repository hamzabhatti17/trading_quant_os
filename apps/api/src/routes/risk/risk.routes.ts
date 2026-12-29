import type { ApiResponse, AuditEntry, RiskOverview } from '@quant-os/shared-types';
import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { z } from 'zod';

import { actorOf, audit, listAudit } from '../../services/audit.service';
import { RiskLimitsBody, RiskService } from '../../services/risk/risk.service';
import { telegram } from '../../services/telegram.service';
import { AppError } from '../../utils/typed-errors';

const Book = z.object({ book: z.enum(['paper', 'live']).default('paper') });
const Reason = z.object({ reason: z.string().trim().min(3).max(300) });
const Resume = z.object({ confirm: z.literal('RESUME'), reason: z.string().trim().min(3).max(300) });
const Pause = Reason.extend({ paused: z.boolean() });
const Id = z.object({ id: z.string().uuid() });
const AuditQuery = z.object({
  kind: z.enum(['signal', 'decision', 'setting', 'kill_switch', 'strategy', 'alert']).optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** Limits, the kill switch, open positions, the audit log and Telegram alerts. */
export const riskRoutes: FastifyPluginAsync = async (app: FastifyInstance): Promise<void> => {
  app.addHook('preHandler', app.authenticate);
  const editor = { preHandler: [app.requireRole('admin', 'editor')] };
  const admin = { preHandler: [app.requireRole('admin')] };
  const risk = new RiskService();
  const ok = <T>(data: T, requestId: string): ApiResponse<T> => ({ success: true, data, requestId });

  app.get('/', async (request): Promise<ApiResponse<RiskOverview>> =>
    ok(await risk.overview(Book.parse(request.query).book), request.id));

  app.get('/audit', editor, async (request): Promise<ApiResponse<AuditEntry[]>> =>
    ok(await listAudit(AuditQuery.parse(request.query)), request.id));

  app.put('/limits', admin, async (request) => {
    await risk.setLimits(RiskLimitsBody.parse(request.body), actorOf(request));
    return ok(null, request.id);
  });

  // Stopping is easy; starting again needs an admin, a typed word and a reason.
  app.post('/halt', editor, async (request) => {
    await risk.halt(Reason.parse(request.body).reason, actorOf(request));
    return ok(null, request.id);
  });
  app.post('/resume', admin, async (request) => {
    await risk.resume(Resume.parse(request.body).reason, actorOf(request));
    return ok(null, request.id);
  });
  app.post('/strategies/:id/pause', editor, async (request) => {
    const { paused, reason } = Pause.parse(request.body);
    if (!paused && request.user?.role !== 'admin') throw AppError.conflict('Only an admin can resume a strategy');
    await risk.setStrategyPaused(Id.parse(request.params).id, paused, reason, actorOf(request));
    return ok(null, request.id);
  });

  app.post('/telegram/link', admin, async (request) => ok(await telegram.startLink(), request.id));
  app.post('/telegram/confirm', admin, async (request) => {
    const linked = await telegram.finishLink();
    await audit({ kind: 'setting', actor: actorOf(request), message: `Telegram alerts go to ${linked.chat_name}` });
    telegram.alert('✅ Quant OS alerts are on.');
    return ok(linked, request.id);
  });
  app.post('/telegram/test', admin, async (request) => {
    const problem = await telegram.send('Test message from Quant OS.');
    if (problem) throw AppError.conflict(`Not delivered: ${problem}`);
    return ok(null, request.id);
  });
  app.delete('/telegram', admin, async (request) => {
    await telegram.unlink();
    await audit({ kind: 'setting', actor: actorOf(request), message: 'Telegram alerts turned off' });
    return ok(null, request.id);
  });
};
