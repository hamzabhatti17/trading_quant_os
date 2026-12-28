import { ApiResponse, Signal, SignalStatus, SignalType } from '@quant-os/shared-types';
import { FastifyContextConfig, FastifyInstance, FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { eq, and, isNotNull, sql } from 'drizzle-orm';
import { signals } from '../../db/schema';
import { config } from '../../config';
import { actorOf } from '../../services/audit.service';

// Extend Fastify's ContextConfig so route-level `config: { skipAuth: true }` type-checks
declare module 'fastify' {
  interface FastifyContextConfig {
    skipAuth?: boolean;
  }
}

import {
  CreateSignalBody,
  EarlyExitBody,
  ManualValidateBody,
  NotTakenBody,
  RecordOutcomeBody,
  SignalsQueryParams,
  UpdateSignalStatusBody,
} from './signals.schema';
import { SignalsService } from './signals.service';

const ParamsWithId = z.object({
  id: z.string().uuid(),
});

const SignalStatsQueryParams = z.object({
  strategy_id: z.string().uuid().optional(),
  pair: z.string().optional(),
  // One type or a comma-separated list; the Analytics page sends "live,paper".
  type: z
    .string()
    .transform((value) => value.split(',').map((t) => t.trim()).filter(Boolean))
    .pipe(z.array(z.nativeEnum(SignalType)).min(1))
    .optional(),
  days: z.union([z.coerce.number(), z.string()]).optional().default('all'),
});

type SignalStatsQueryParamsType = z.infer<typeof SignalStatsQueryParams>;

interface ExpireStaleRoute {
  Reply: ApiResponse<{ expired_count: number }>;
}

/** Factory to create a SignalsService instance bound to the current request server */
function createService(request: FastifyRequest): SignalsService {
  return new SignalsService(request.server.db, request.server.io, request.server.queues, request.server.redis, actorOf(request));
}

export const signalsRoutes: FastifyPluginAsync = async (app: FastifyInstance): Promise<void> => {
  // All signal routes require authentication.
  // Routes that set config.skipAuth = true (internal service routes) bypass this check.
  app.addHook('preHandler', async (request, reply) => {
    if (request.routeOptions?.config?.skipAuth) {
      return; // internal route — auth handled inside the route handler
    }
    return app.authenticate(request, reply);
  });

  // GET / - List signals with query filters
  app.get<{
    Querystring: z.infer<typeof SignalsQueryParams>;
  }>('/', async (request, _reply): Promise<ApiResponse<ReturnType<SignalsService['findAll']> extends Promise<infer T> ? T : never>> => {
    const queryParams = SignalsQueryParams.parse(request.query);
    const service = createService(request);
    const result = await service.findAll(queryParams);

    request.log.info(
      { action: 'find_all_signals', filters: queryParams },
      'Retrieved paginated signals successfully'
    );

    return { success: true, data: result, requestId: request.id };
  });

  // GET /stats - Get signal analytics aggregated metrics
  app.get<{
    Querystring: SignalStatsQueryParamsType;
  }>('/stats', async (request, _reply) => {
    const filters = SignalStatsQueryParams.parse(request.query);
    const service = createService(request);
    const stats = await service.getStats(filters);

    request.log.info(
      { action: 'get_signal_stats', filters },
      'Retrieved signal metrics and statistics successfully'
    );

    const response: ApiResponse<typeof stats> = {
      success: true,
      data: stats,
      requestId: request.id,
    };
    return response;
  });

  // GET /stats/sessions - Get signal stats broken down by trading session
  app.get<{
    Querystring: SignalStatsQueryParamsType;
  }>('/stats/sessions', async (request, _reply) => {
    const filters = SignalStatsQueryParams.parse(request.query);
    const service = createService(request);
    const stats = await service.getStats(filters);

    request.log.info(
      { action: 'get_signal_stats_sessions', filters },
      'Retrieved signal session breakdown statistics successfully'
    );

    // Extract and enrich the bySession data
    const bySession = (stats.bySession as Array<{
      session: string;
      total_count: number;
      win_rate: number;
      avg_planned_rr: number;
      avg_actual_rr: number;
    }> || []).map((s) => ({
      session: s.session,
      count: s.total_count,
      wins: Math.round(s.total_count * s.win_rate),
      losses: Math.round(s.total_count * (1 - s.win_rate)),
      win_rate: s.win_rate,
      avg_planned_rr: s.avg_planned_rr,
      avg_actual_rr: s.avg_actual_rr,
      r_capture: s.avg_planned_rr > 0 ? s.avg_actual_rr / s.avg_planned_rr : 0,
    }));

    const response: ApiResponse<typeof bySession> = {
      success: true,
      data: bySession,
      requestId: request.id,
    };
    return response;
  });

  // GET /stats/pairs - Get signal stats broken down by currency pair
  app.get<{
    Querystring: SignalStatsQueryParamsType;
  }>('/stats/pairs', async (request, _reply) => {
    const filters = SignalStatsQueryParams.parse(request.query);
    const service = createService(request);
    const stats = await service.getStats(filters);

    request.log.info(
      { action: 'get_signal_stats_pairs', filters },
      'Retrieved signal pair breakdown statistics successfully'
    );

    // Extract and enrich the byPair data
    const byPair = (stats.byPair as Array<{
      pair: string;
      total_count: number;
      win_rate: number;
      avg_planned_rr: number;
      avg_actual_rr: number;
    }> || []).map((p) => ({
      pair: p.pair,
      asset_class: p.pair.includes('BTC') || p.pair.includes('ETH') || p.pair.includes('SOL') ? 'crypto' : 'forex',
      count: p.total_count,
      wins: Math.round(p.total_count * p.win_rate),
      losses: Math.round(p.total_count * (1 - p.win_rate)),
      win_rate: p.win_rate,
      avg_planned_rr: p.avg_planned_rr,
      avg_actual_rr: p.avg_actual_rr,
      r_capture: p.avg_planned_rr > 0 ? p.avg_actual_rr / p.avg_planned_rr : 0,
      early_exit_accuracy: 0,
      skip_accuracy: 0,
    }));

    const response: ApiResponse<typeof byPair> = {
      success: true,
      data: byPair,
      requestId: request.id,
    };
    return response;
  });

  // GET /:id - Get signal by ID, including exit analysis if available
  app.get<{
    Params: z.infer<typeof ParamsWithId>;
  }>('/:id', async (request, _reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const service = createService(request);
    const signal = await service.findById(id);

    request.log.info(
      { signalId: id, action: 'find_signal_by_id' },
      'Retrieved signal by ID successfully'
    );

    const response: ApiResponse<typeof signal> = {
      success: true,
      data: signal,
      requestId: request.id,
    };
    return response;
  });

  // GET /:id/replay-data - Get historical trade replay data
  app.get<{
    Params: z.infer<typeof ParamsWithId>;
  }>('/:id/replay-data', async (request, _reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const service = createService(request);
    const result = await service.getReplayData(id);

    request.log.info(
      { signalId: id, action: 'get_replay_data' },
      'Retrieved trade replay data successfully'
    );

    const response: ApiResponse<typeof result> = {
      success: true,
      data: result,
      requestId: request.id,
    };
    return response;
  });

  // POST / - Create a new signal
  app.post<{
    Body: z.infer<typeof CreateSignalBody>;
  }>('/', {
    preHandler: [app.requireRole('admin', 'editor')],
  }, async (request, reply) => {
    const body = CreateSignalBody.parse(request.body);
    const service = createService(request);
    const created = await service.create(body);

    request.log.info(
      { signalId: created.id, strategyId: created.strategy_id, action: 'create_signal' },
      'Created new signal successfully'
    );

    reply.status(201);
    const response: ApiResponse<Signal> = {
      success: true,
      data: created,
      requestId: request.id,
    };
    return response;
  });

  // PATCH /:id/status - Update signal status
  app.patch<{
    Params: z.infer<typeof ParamsWithId>;
    Body: z.infer<typeof UpdateSignalStatusBody>;
  }>('/:id/status', {
    preHandler: [app.requireRole('admin', 'editor')],
  }, async (request, _reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const body = UpdateSignalStatusBody.parse(request.body);
    const service = createService(request);
    const updated = await service.updateStatus(id, body);

    request.log.info(
      { signalId: id, newStatus: updated.status, action: 'update_signal_status' },
      'Updated signal status successfully'
    );

    const response: ApiResponse<Signal> = {
      success: true,
      data: updated,
      requestId: request.id,
    };
    return response;
  });

  // POST /:id/outcome - Record outcome of an executed signal
  app.post<{
    Params: z.infer<typeof ParamsWithId>;
    Body: z.infer<typeof RecordOutcomeBody>;
  }>('/:id/outcome', {
    preHandler: [app.requireRole('admin', 'editor')],
  }, async (request, _reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const body = RecordOutcomeBody.parse(request.body);
    const service = createService(request);
    const updated = await service.recordOutcome(id, body);

    request.log.info(
      { signalId: id, outcome: updated.outcome, status: updated.status, action: 'record_outcome' },
      'Recorded signal outcome successfully'
    );

    const response: ApiResponse<Signal> = {
      success: true,
      data: updated,
      requestId: request.id,
    };
    return response;
  });

  // POST /:id/early-exit - Record early exit of an executed signal
  app.post<{
    Params: z.infer<typeof ParamsWithId>;
    Body: z.infer<typeof EarlyExitBody>;
  }>('/:id/early-exit', {
    preHandler: [app.requireRole('admin', 'editor')],
  }, async (request, _reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const body = EarlyExitBody.parse(request.body);
    const service = createService(request);
    const updated = await service.recordEarlyExit(id, body);

    request.log.info(
      { signalId: id, exitPrice: body.exit_price, reason: body.reason, action: 'record_early_exit' },
      'Recorded signal early exit successfully'
    );

    const response: ApiResponse<Signal> = {
      success: true,
      data: updated,
      requestId: request.id,
    };
    return response;
  });

  // POST /:id/not-taken - Record not taken signal (missed / skipped)
  app.post<{
    Params: z.infer<typeof ParamsWithId>;
    Body: z.infer<typeof NotTakenBody>;
  }>('/:id/not-taken', {
    preHandler: [app.requireRole('admin', 'editor')],
  }, async (request, _reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const body = NotTakenBody.parse(request.body);
    const service = createService(request);
    const updated = await service.recordNotTaken(id, body);

    request.log.info(
      { signalId: id, reason: body.reason, action: 'record_not_taken' },
      'Recorded signal not taken successfully'
    );

    const response: ApiResponse<Signal> = {
      success: true,
      data: updated,
      requestId: request.id,
    };
    return response;
  });

  // POST /:id/manual-validate - Human manually sets validation when system is inconclusive
  // Only allowed when current validation is null (inconclusive)
  app.post<{
    Params: z.infer<typeof ParamsWithId>;
    Body: z.infer<typeof ManualValidateBody>;
  }>('/:id/manual-validate', async (request, _reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const body = ManualValidateBody.parse(request.body);
    const service = createService(request);
    const updated = await service.manualValidate(id, body);

    request.log.info(
      {
        signalId: id,
        exitCorrect: body.exit_correct,
        skipValidated: body.skip_validated,
        action: 'manual_validate_signal',
      },
      'Manual validation recorded successfully'
    );

    const response: ApiResponse<Signal> = {
      success: true,
      data: updated,
      requestId: request.id,
    };
    return response;
  });

  // POST /expire-stale - Expire stale signals
  // Called by the Python quant scheduler — authenticated via x-internal-key header,
  // NOT via a user JWT.  The global authenticate preHandler set at the top of this
  // plugin is intentionally overridden here by providing an empty preHandler array.
  app.post<ExpireStaleRoute>('/expire-stale', {
    preHandler: [],  // skip the global authenticate hook for this internal route
    config: { skipAuth: true },
  }, async (request, reply) => {
    const internalKey = request.headers['x-internal-key'];
    if (!internalKey || internalKey !== config.INTERNAL_API_KEY) {
      reply.status(401);
      return {
        success: false,
        data: { expired_count: 0 },
        error: 'UNAUTHORIZED',
        requestId: request.id,
      };
    }

    const service = createService(request);
    const count = await service.expireStale();

    request.log.info(
      { expiredCount: count, action: 'expire_stale_signals' },
      `Expired ${count} stale signals successfully`
    );

    const response: ApiResponse<{ expired_count: number }> = {
      success: true,
      data: { expired_count: count },
      requestId: request.id,
    };
    return response;
  });

  // DELETE /:id - Prevent deleting signals (return 405 Method Not Allowed)
  app.delete<{
    Params: z.infer<typeof ParamsWithId>;
  }>('/:id', async (request, reply) => {
    const { id } = ParamsWithId.parse(request.params);
    request.log.warn(
      { signalId: id, action: 'attempt_delete_signal' },
      'Rejected signal deletion attempt: Signals are never deleted'
    );

    reply.status(405);
    const response: ApiResponse<null> = {
      success: false,
      data: null,
      error: 'Signals cannot be deleted',
      requestId: request.id,
    };
    return response;
  });

  // GET /:id/exit-suggestion - Get AI exit suggestion for open executed signal
  app.get<{
    Params: z.infer<typeof ParamsWithId>;
  }>('/:id/exit-suggestion', async (request, reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const service = createService(request);

    let signal;
    try {
      signal = await service.findById(id);
    } catch {
      reply.status(404);
      return { success: false, error: 'Signal not found', requestId: request.id };
    }

    if (signal.status !== SignalStatus.Executed) {
      reply.status(404);
      return { success: false, error: 'Signal is not in executed status', requestId: request.id };
    }

    // Check if enough historical data (20+ closed trades for the same strategy)
    const dbClient = request.server.db;
    const [totalClosed] = await dbClient
      .select({ count: sql<number>`count(*)` })
      .from(signals)
      .where(
        and(
          eq(signals.strategy_id, signal.strategy_id),
          isNotNull(signals.closed_at)
        )
      );

    const closedCount = Number(totalClosed?.count ?? 0);
    if (closedCount < 20) {
      return {
        success: true,
        data: { available: false, reason: 'Need 20+ closed trades' },
        requestId: request.id,
      };
    }

    const { ExitPredictorService } = await import('../../services/ai/exit-predictor.service');
    const predictor = new ExitPredictorService(dbClient, request.server.redis);
    const suggestion = await predictor.suggestExitForOpenTrade(id);

    return {
      success: true,
      data: suggestion,
      requestId: request.id,
    };
  });

  // GET /:id/live-r - Calculate current R in real-time
  app.get<{
    Params: z.infer<typeof ParamsWithId>;
  }>('/:id/live-r', async (request, reply) => {
    const { id } = ParamsWithId.parse(request.params);
    const service = createService(request);

    let signal;
    try {
      signal = await service.findById(id);
    } catch {
      reply.status(404);
      return { success: false, error: 'Signal not found', requestId: request.id };
    }

    const entry = parseFloat(signal.entry_price.toString());
    const sl = parseFloat(signal.sl_price.toString());
    const tp = parseFloat(signal.tp_price.toString());
    const direction: 'long' | 'short' = tp > entry ? 'long' : 'short';

    let currentPrice = entry;
    const redis = request.server.redis;
    if (redis) {
      try {
        const priceStr = await redis.get(`price:${signal.pair}`);
        if (priceStr) {
          const parsed = parseFloat(priceStr);
          if (!isNaN(parsed) && parsed > 0) {
            currentPrice = parsed;
          } else {
            try {
              const jsonParsed = JSON.parse(priceStr);
              const extracted = parseFloat(jsonParsed.price ?? jsonParsed.close ?? '');
              if (!isNaN(extracted) && extracted > 0) {
                currentPrice = extracted;
              }
            } catch {}
          }
        }
      } catch (err) {
        request.log.warn({ err, signalId: id }, 'Failed to fetch live price from Redis for R calculation');
      }
    }

    const { calculateActualRR } = await import('@quant-os/shared-utils');
    const current_r = calculateActualRR(entry, sl, currentPrice, direction);

    return {
      success: true,
      data: {
        current_r,
        current_price: currentPrice,
        last_updated: new Date().toISOString(),
      },
      requestId: request.id,
    };
  });
};

export default signalsRoutes;
