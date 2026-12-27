import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { getLogBuffer } from '../utils/log-buffer';
import { logger } from '../utils/logger';

import { buildHealthResponse, type HealthResponse } from './health.routes';

const LogsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(20),
  level: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).optional(),
});

const QueuesQuery = z.object({});

/**
 * Authenticated system endpoints. Used by the /system dashboard page.
 * Public /api/health lives in `./health.routes.ts` (no auth, always 200).
 */
export const systemRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  app.addHook('preHandler', app.authenticate);

  // GET /api/system/health — alias for /api/health but authenticated
  // Wrapped in the standard envelope: the dashboard's API client unwraps
  // `data`, so the bare object made every service read as down.
  app.get<{ Reply: { success: true; data: HealthResponse } }>('/system/health', async (_request) => {
    return { success: true as const, data: await buildHealthResponse(app) };
  });

  // GET /api/system/queues — BullMQ queue depths
  app.get('/system/queues', async (request: FastifyRequest, reply: FastifyReply) => {
    QueuesQuery.parse(request.query ?? {});
    if (!app.queues) {
      reply.status(503);
      return {
        success: false,
        data: null,
        error: 'Queues are not available (Redis is offline)',
        requestId: request.id,
      };
    }

    const q = app.queues;
    const queueNames = [
      ['backtest', q.backtest],
      ['health-recalc', q.healthRecalc],
      ['exit-validation', q.exitValidation],
      ['skip-validation', q.skipValidation],
      ['signal-expiry', q.signalExpiry],
      ['ai-analysis', q.aiAnalysis],
      ['ai-insights', q.aiInsights],
      ['expiry-warning', q.expiryWarning],
    ] as const;

    const depths = await Promise.all(
      queueNames.map(async ([name, queue]) => {
        try {
          const counts = await queue.getJobCounts(
            'waiting',
            'active',
            'completed',
            'failed',
            'delayed',
            'paused',
          );
          return { name, available: true, counts };
        } catch (err: unknown) {
          logger.warn(
            { err, queue: name },
            `Failed to read counts for queue ${name}`,
          );
          return {
            name,
            available: false,
            error: err instanceof Error ? err.message : 'unknown',
          };
        }
      }),
    );

    return {
      success: true,
      data: {
        redis_connected: !!app.redis,
        queues: depths,
        fetched_at: new Date().toISOString(),
      },
      requestId: request.id,
    };
  });

  // GET /api/system/logs — last N log lines from the in-memory buffer
  app.get<{
    Querystring: { limit?: number; level?: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal' };
  }>('/system/logs', async (request, _reply) => {
    const query = LogsQuery.parse(request.query ?? {});
    const buffer = getLogBuffer();
    const lines = query.level
      ? buffer.filter((line) => line.level === query.level).slice(-query.limit)
      : buffer.slice(-query.limit);

    return {
      success: true,
      data: {
        count: lines.length,
        total_buffered: buffer.length,
        lines: lines.map((line) => ({
          timestamp: line.timestamp,
          level: line.level,
          message: line.message,
          ...(line.context ? { context: line.context } : {}),
        })),
      },
      requestId: request.id,
    };
  });
};

export default systemRoutes;
