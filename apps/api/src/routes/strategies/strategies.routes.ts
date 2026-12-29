import { ApiResponse, Strategy, StrategyGate, StrategyHealthMetrics } from '@quant-os/shared-types';
import { FastifyInstance, FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { actorOf, audit } from '../../services/audit.service';
import { PromotionGateService } from '../../services/promotion-gate.service';

import {
  CreateStrategyBody,
  UpdateStrategyBody,
  TransitionStatusBody,
  StrategiesQueryParams,
} from './strategies.schema';
import { StrategiesService } from './strategies.service';

const ParamsWithId = z.object({
  id: z.string().uuid(),
});

interface StatsRoute {
  Reply: ApiResponse<{ activeStrategies: number; degradingStrategies: number; systemHealth: number }>;
}

function createService(request: FastifyRequest): StrategiesService {
  return new StrategiesService(request.server.db, request.server.redis);
}

export const strategiesRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  // All strategy routes require authentication
  app.addHook('preHandler', app.authenticate);

  // GET / - List strategies with filters
  app.get<{
    Querystring: z.infer<typeof StrategiesQueryParams>;
  }>('/', async (request, _reply) => {
    const queryParams = StrategiesQueryParams.parse(request.query);
    const service = createService(request);
    
    const result = await service.findAll(queryParams);
    
    request.log.info(
      { action: 'find_all_strategies', filters: queryParams },
      'Retrieved paginated strategies'
    );

    const response: ApiResponse<typeof result> = {
      success: true,
      data: result,
      requestId: request.id,
    };
    return response;
  });

  // GET /stats - Get strategy aggregated statistics
  app.get<StatsRoute>('/stats', async (request, _reply) => {
    const service = createService(request);
    const stats = await service.getStats();
    
    request.log.info(
      { action: 'get_strategy_stats' },
      'Retrieved strategy statistics successfully'
    );

    const response: ApiResponse<typeof stats> = {
      success: true,
      data: stats,
      requestId: request.id,
    };
    return response;
  });

  // GET /compare?ids=id1,id2,id3 - Compare up to 3 strategies with their latest health
  // NOTE: Must be registered BEFORE /:id to avoid Fastify matching "compare" as a UUID param
  app.get<{
    Querystring: { ids: string };
  }>('/compare', async (request, _reply) => {
    const { ids } = request.query;
    if (!ids) {
      return { success: false, error: 'ids query param is required', requestId: request.id };
    }

    const idList = ids.split(',').map((id) => id.trim()).filter(Boolean);
    if (idList.length < 2 || idList.length > 3) {
      return { success: false, error: 'Provide 2 or 3 strategy IDs', requestId: request.id };
    }

    const service = createService(request);
    const results = await Promise.all(
      idList.map(async (id) => {
        try {
          const strategy = await service.findById(id);
          const health = await service.findLatestHealth(id);
          return { ...strategy, health };
        } catch {
          return null;
        }
      })
    );

    const filtered = results.filter(Boolean);

    const response: ApiResponse<typeof filtered> = {
      success: true,
      data: filtered,
      requestId: request.id,
    };
    return response;
  });

  // GET /:id - Get strategy details by ID
  app.get<{
    Params: z.infer<typeof ParamsWithId>;
  }>('/:id', async (request, _reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const service = createService(request);
    
    const strategy = await service.findById(id);
    
    request.log.info(
      { strategyId: id, action: 'find_strategy_by_id' },
      'Retrieved strategy details'
    );

    const response: ApiResponse<Strategy> = {
      success: true,
      data: strategy,
      requestId: request.id,
    };
    return response;
  });

  // GET /:id/versions - Get strategy version history
  app.get<{
    Params: z.infer<typeof ParamsWithId>;
  }>('/:id/versions', async (request, _reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const service = createService(request);
    
    const history = await service.findVersionHistory(id);
    
    request.log.info(
      { strategyId: id, action: 'find_strategy_version_history' },
      'Retrieved strategy version history'
    );

    const response: ApiResponse<Strategy[]> = {
      success: true,
      data: history,
      requestId: request.id,
    };
    return response;
  });

  // GET /:id/health - Get latest strategy health row
  app.get<{
    Params: z.infer<typeof ParamsWithId>;
  }>('/:id/health', async (request, _reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const service = createService(request);
    
    const health = await service.findLatestHealth(id);
    
    request.log.info(
      { strategyId: id, action: 'find_strategy_health' },
      'Retrieved latest strategy health'
    );

    const response: ApiResponse<StrategyHealthMetrics | null> = {
      success: true,
      data: health,
      requestId: request.id,
    };
    return response;
  });

  // GET /:id/health-history - Get strategy health calculation history
  app.get<{
    Params: z.infer<typeof ParamsWithId>;
    Querystring: { limit?: string };
  }>('/:id/health-history', async (request, _reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const { limit } = request.query;
    const service = createService(request);
    
    const history = await service.findHealthHistory(id, limit ? parseInt(limit) : 50);
    
    request.log.info(
      { strategyId: id, action: 'find_strategy_health_history', limit: limit || 50 },
      'Retrieved strategy health history'
    );

    const response: ApiResponse<StrategyHealthMetrics[]> = {
      success: true,
      data: history,
      requestId: request.id,
    };
    return response;
  });

  // POST / - Create a new strategy
  app.post<{
    Body: z.infer<typeof CreateStrategyBody>;
  }>('/', {
    preHandler: [app.requireRole('admin', 'editor')],
  }, async (request, reply) => {
    const body = CreateStrategyBody.parse(request.body);
    const service = createService(request);
    
    const created = await service.create(body);
    await audit({ kind: 'strategy', actor: actorOf(request), message: `Created ${created.name}`, strategy_id: created.id });
    
    request.log.info(
      { strategyId: created.id, action: 'create_strategy' },
      'Created new strategy'
    );

    reply.status(201);
    const response: ApiResponse<Strategy> = {
      success: true,
      data: created,
      requestId: request.id,
    };
    return response;
  });

  // PATCH /:id - Update or version strategy
  app.patch<{
    Params: z.infer<typeof ParamsWithId>;
    Body: z.infer<typeof UpdateStrategyBody>;
  }>('/:id', {
    preHandler: [app.requireRole('admin', 'editor')],
  }, async (request, _reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const body = UpdateStrategyBody.parse(request.body);
    const service = createService(request);
    
    const updated = await service.update(id, body);
    await audit({ kind: 'strategy', actor: actorOf(request), message: `Edited ${updated.name} (${Object.keys(body).join(', ')})`, strategy_id: updated.id });
    
    request.log.info(
      { strategyId: updated.id, action: 'update_strategy', isNewVersion: updated.id !== id },
      'Updated strategy successfully'
    );

    const response: ApiResponse<Strategy> = {
      success: true,
      data: updated,
      requestId: request.id,
    };
    return response;
  });

  // GET /:id/gate - What the strategy still needs before it can be promoted
  app.get<{ Params: z.infer<typeof ParamsWithId> }>('/:id/gate', async (request) => {
    const { id } = ParamsWithId.parse(request.params);
    const gate = await new PromotionGateService(request.server.db).evaluate(id);
    const response: ApiResponse<StrategyGate> = { success: true, data: gate, requestId: request.id };
    return response;
  });

  // POST /:id/transition - Transition strategy status
  app.post<{
    Params: z.infer<typeof ParamsWithId>;
    Body: z.infer<typeof TransitionStatusBody>;
  }>('/:id/transition', {
    preHandler: [app.requireRole('admin', 'editor')],
  }, async (request, _reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const body = TransitionStatusBody.parse(request.body);
    const service = createService(request);
    
    // Fetch the current strategy first to get the old status
    const current = await service.findById(id);
    const updated = await service.transitionStatus(id, body);
    await audit({ kind: 'strategy', actor: actorOf(request), message: `${updated.name}: ${current.status} → ${body.new_status}${body.notes ? ` (${body.notes})` : ''}`, strategy_id: id });
    
    // Emit socket event if WS server is initialized on Fastify
    if (request.server.io) {
      request.server.io.emit('strategy:status_changed', {
        id,
        old_status: current.status,
        new_status: body.new_status,
      });
    }

    request.log.info(
      {
        strategyId: id,
        action: 'transition_strategy_status',
        oldStatus: current.status,
        newStatus: body.new_status,
      },
      'Strategy status transitioned successfully'
    );

    const response: ApiResponse<Strategy> = {
      success: true,
      data: updated,
      requestId: request.id,
    };
    return response;
  });

  // POST /:id/recalc - Trigger health recalculation job
  app.post<{
    Params: z.infer<typeof ParamsWithId>;
  }>('/:id/recalc', async (request, reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const service = createService(request);
    
    // Verify strategy exists first
    await service.findById(id);

    // Queue health recalc job
    if (request.server.queues && request.server.queues.healthRecalc) {
      await request.server.queues.healthRecalc.add('HEALTH_RECALC', { strategyId: id });
      
      request.log.info(
        { strategyId: id, action: 'trigger_health_recalc' },
        'Queued strategy health recalculation successfully'
      );

      const response: ApiResponse<{ strategy_id: string; status: string }> = {
        success: true,
        data: { strategy_id: id, status: 'queued' },
        requestId: request.id,
      };
      return response;
    } else {
      reply.status(500);
      return {
        success: false,
        error: 'Health recalculation queue is not initialized',
        requestId: request.id,
      };
    }
  });

  // DELETE /:id - Soft delete strategy
  app.delete<{
    Params: z.infer<typeof ParamsWithId>;
  }>('/:id', {
    preHandler: [app.requireRole('admin')],
  }, async (request, _reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const service = createService(request);
    
    await service.softDelete(id);
    await audit({ kind: 'strategy', actor: actorOf(request), message: 'Deleted the strategy', strategy_id: id });
    
    request.log.info(
      { strategyId: id, action: 'delete_strategy' },
      'Strategy soft deleted'
    );

    const response: ApiResponse<void> = {
      success: true,
      data: undefined,
      requestId: request.id,
      message: 'Strategy soft deleted successfully',
    };
    return response;
  });
};

export default strategiesRoutes;
