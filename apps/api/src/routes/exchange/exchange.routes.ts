import type { ApiResponse, ExchangeOverview } from '@quant-os/shared-types';
import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { z } from 'zod';

import { actorOf } from '../../services/audit.service';
import { twoFactor } from '../../services/auth/two-factor.service';
import { executor } from '../../services/exchange/executor';

const Code = z.object({ code: z.string().optional() });
const Connect = Code.extend({
  key: z.string().trim().regex(/^[A-Za-z0-9]{20,128}$/, 'This does not look like an API key'),
  secret: z.string().trim().regex(/^[A-Za-z0-9]{20,128}$/, 'This does not look like an API secret'),
});
const Configure = Code.extend({ enabled: z.boolean(), strategy_ids: z.array(z.string().uuid()).max(50) });
const Reason = z.object({ reason: z.string().trim().min(3).max(150) });

/** Orders on the Binance testnet. Anything that can start trading needs an admin and a one-time code; stopping does not. */
export const exchangeRoutes: FastifyPluginAsync = async (app: FastifyInstance): Promise<void> => {
  app.addHook('preHandler', app.authenticate);
  const editor = { preHandler: [app.requireRole('admin', 'editor')] };
  const admin = { preHandler: [app.requireRole('admin')] };
  const ok = <T>(data: T, requestId: string): ApiResponse<T> => ({ success: true, data, requestId });

  app.get('/', async (request): Promise<ApiResponse<ExchangeOverview>> => ok(await executor.overview(), request.id));

  app.post('/connect', admin, async (request) => {
    const { key, secret, code } = Connect.parse(request.body);
    await twoFactor.require(request.user!.id, code);
    await executor.connect(key, secret, actorOf(request));
    return ok(null, request.id);
  });
  app.post('/disconnect', admin, async (request) => {
    await executor.disconnect(actorOf(request));
    return ok(null, request.id);
  });
  app.put('/settings', admin, async (request) => {
    const { enabled, strategy_ids, code } = Configure.parse(request.body);
    if (enabled) await twoFactor.require(request.user!.id, code);
    await executor.configure(enabled, strategy_ids, actorOf(request));
    return ok(null, request.id);
  });
  app.post('/unfreeze', admin, async (request) => {
    const { reason, code } = Reason.merge(Code).parse(request.body);
    await twoFactor.require(request.user!.id, code);
    await executor.unfreeze(reason, actorOf(request));
    return ok(null, request.id);
  });
  app.post('/close-all', editor, async (request) =>
    ok(await executor.closeAll(Reason.parse(request.body).reason, actorOf(request)), request.id));
};
