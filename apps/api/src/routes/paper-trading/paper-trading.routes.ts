import { FastifyInstance, FastifyPluginAsync } from 'fastify';

import { actorOf, audit } from '../../services/audit.service';
import { proxyJson } from '../../utils/quant-engine';

/**
 * Paper trading control proxy in front of the quant engine's /paper-trading/*.
 * The browser never talks to the engine directly. Every route needs a login;
 * starting and stopping also needs the admin or editor role.
 */
export const paperTradingRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  app.addHook('preHandler', app.authenticate);
  const canControl = { preHandler: [app.requireRole('admin', 'editor')] };

  // POST /api/paper-trading/start
  app.post('/start', canControl, async (request, reply) => {
    request.log.info({ action: 'paper_trading_start', userId: request.user?.id }, 'Starting paper trading');
    await audit({ kind: 'setting', actor: actorOf(request), message: 'Paper trading started' });
    return proxyJson('/paper-trading/start', request, reply, 'POST', 'proxy_paper_trading_start');
  });

  // POST /api/paper-trading/stop
  app.post('/stop', canControl, async (request, reply) => {
    request.log.info({ action: 'paper_trading_stop', userId: request.user?.id }, 'Stopping paper trading');
    await audit({ kind: 'setting', actor: actorOf(request), message: 'Paper trading stopped' });
    return proxyJson('/paper-trading/stop', request, reply, 'POST', 'proxy_paper_trading_stop');
  });

  // GET /api/paper-trading/status
  app.get('/status', async (request, reply) =>
    proxyJson('/paper-trading/status', request, reply, 'GET', 'proxy_paper_trading_status')
  );
};

export default paperTradingRoutes;
