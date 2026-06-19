import { performance } from 'perf_hooks';

import { sql } from 'drizzle-orm';
import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';

import { signals } from '../db/schema';
import { STATUS_MAP_FROM_DB } from '../routes/signals/signals.service';
import {
  apiRequestDurationHistogram,
  bullmqQueueDepthGauge,
  register,
  signalsByStatusGauge,
} from '../utils/metrics';

const metricsPlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  // 1. Expose GET /metrics endpoint
  fastify.get('/metrics', async (request, reply) => {
    try {
      reply.type(register.contentType);
      return await register.metrics();
    } catch (err) {
      fastify.log.error({ err }, 'Error generating metrics');
      reply.status(500).send({ error: 'Failed to generate metrics' });
      return;
    }
  });

  // 2. Add request duration tracking hooks
  fastify.addHook('onRequest', async (request) => {
    (request as any).metricsStartTime = performance.now();
  });

  fastify.addHook('onResponse', async (request, reply) => {
    const startTime = (request as any).metricsStartTime;
    if (startTime) {
      const durationMs = performance.now() - startTime;
      const durationSeconds = durationMs / 1000;
      const method = request.method;
      const route = request.routeOptions?.url || (request as any).routerPath || 'unknown';
      const status = String(reply.statusCode);

      // Ignore standard metrics and health-check endpoints from route-duration tracking to avoid noise
      if (route !== '/metrics' && route !== '/api/health') {
        apiRequestDurationHistogram.labels(method, route, status).observe(durationSeconds);
      }
    }
  });

  // 3. Periodically collect signal status counts from database
  const collectSignalStatusCounts = async () => {
    try {
      const dbCounts = await fastify.db
        .select({
          status: signals.status,
          count: sql<number>`count(*)`
        })
        .from(signals)
        .groupBy(signals.status);

      // Initialize all statuses to 0 first to clear out any old values
      const allStatuses = [
        'generated', 'ai_analyzed', 'pending_review', 'approved', 'rejected',
        'not_taken_missed', 'not_taken_skipped', 'executed', 'closed_win',
        'closed_loss', 'closed_early_exit', 'closed_breakeven', 'expired'
      ];
      for (const dbStatus of allStatuses) {
        const statusStr = STATUS_MAP_FROM_DB[dbStatus] || dbStatus;
        signalsByStatusGauge.labels(statusStr).set(0);
      }

      // Set the actual counts
      for (const row of dbCounts) {
        const statusStr = STATUS_MAP_FROM_DB[row.status] || row.status;
        signalsByStatusGauge.labels(statusStr).set(Number(row.count));
      }
    } catch (err) {
      fastify.log.error({ err }, 'Error collecting signal status counts for metrics');
    }
  };

  // Run database collector immediately on start
  collectSignalStatusCounts().catch(err => {
    fastify.log.error({ err }, 'Initial signal status collection failed');
  });

  const signalCollectorInterval = setInterval(() => {
    collectSignalStatusCounts().catch(err => {
      fastify.log.error({ err }, 'Error in periodic signal status collection');
    });
  }, 15000);

  // 4. Periodically collect BullMQ queue depth if queues are initialized
  let queueCollectorInterval: NodeJS.Timeout | undefined;

  if (fastify.queues) {
    const activeQueues = fastify.queues;
    fastify.log.info('Initializing BullMQ queue depth scraping for metrics');

    const collectQueueDepths = async () => {
      try {
        for (const [name, queue] of Object.entries(activeQueues)) {
          const counts = await queue.getJobCounts();
          const depth = (counts.waiting ?? 0) + (counts.active ?? 0) + (counts.delayed ?? 0);
          bullmqQueueDepthGauge.labels(name).set(depth);
        }
      } catch (err) {
        fastify.log.error({ err }, 'Error collecting queue depths for metrics');
      }
    };

    // Run immediately on start
    collectQueueDepths().catch(err => {
      fastify.log.error({ err }, 'Initial queue depth collection failed');
    });

    queueCollectorInterval = setInterval(() => {
      collectQueueDepths().catch(err => {
        fastify.log.error({ err }, 'Error in periodic queue depth collection');
      });
    }, 15000);
  }

  fastify.addHook('onClose', async () => {
    clearInterval(signalCollectorInterval);
    if (queueCollectorInterval) {
      clearInterval(queueCollectorInterval);
    }
  });
};

export default fp(metricsPlugin, {
  name: 'metrics-plugin',
});
