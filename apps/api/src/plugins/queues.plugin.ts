import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { FastifyAdapter } from '@bull-board/fastify';
import basicAuth from '@fastify/basic-auth';
import { Queue, ConnectionOptions } from 'bullmq';
import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import Redis from 'ioredis';

import { config } from '../config';

const queuesPlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  if (!fastify.redis) {
    fastify.log.warn('BullMQ disabled — Redis not available');
    fastify.decorate('queues', null);
    return;
  }

  try {
    const isUpstash = config.REDIS_URL && config.REDIS_URL.startsWith('rediss://');
    const connection: ConnectionOptions = {
      url: config.REDIS_URL,
      maxRetriesPerRequest: null,
      ...(isUpstash ? { tls: {} } : {}),
    };
    const redisClient = new Redis(config.REDIS_URL, {
      maxRetriesPerRequest: null,
      ...(isUpstash ? { tls: {} } : {}),
    });

    // Create Queue instances
    const queues = {
      backtest: new Queue('backtest', { connection }),
      healthRecalc: new Queue('health-recalc', {
        connection,
        defaultJobOptions: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        },
      }),
      exitValidation: new Queue('exit-validation', {
        connection,
        defaultJobOptions: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 5000,
          },
        },
      }),
      skipValidation: new Queue('skip-validation', {
        connection,
        defaultJobOptions: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 5000,
          },
        },
      }),
      signalExpiry: new Queue('signal-expiry', { connection }),
      aiAnalysis: new Queue('ai-analysis', {
        connection,
        defaultJobOptions: {
          attempts: 2,
          backoff: {
            type: 'exponential',
            delay: 3000,
          },
        },
      }),
      aiInsights: new Queue('ai-insights', {
        connection,
        defaultJobOptions: {
          attempts: 2,
          backoff: {
            type: 'fixed',
            delay: 10000,
          },
        },
      }),
      expiryWarning: new Queue('expiry-warning', { connection }),
    };

    // Decorate fastify with these instances
    fastify.decorate('queues', queues);

    // Setup Bull Board
    const serverAdapter = new FastifyAdapter();
    
    createBullBoard({
      queues: [
        new BullMQAdapter(queues.backtest),
        new BullMQAdapter(queues.healthRecalc),
        new BullMQAdapter(queues.exitValidation),
        new BullMQAdapter(queues.skipValidation),
        new BullMQAdapter(queues.signalExpiry),
        new BullMQAdapter(queues.aiAnalysis),
        new BullMQAdapter(queues.aiInsights),
        new BullMQAdapter(queues.expiryWarning),
      ],
      serverAdapter,
    });

    serverAdapter.setBasePath('/admin/queues');

    // Protect the Bull Board dashboard with HTTP Basic Auth
    await fastify.register(async (adminScope) => {
      await adminScope.register(basicAuth, {
        validate: async (username, password, _req, _reply): Promise<Error | undefined> => {
          const validUser = username === config.BULL_BOARD_USERNAME;
          const validPass = password === config.BULL_BOARD_PASSWORD;
          if (!validUser || !validPass) {
            return new Error('Unauthorized');
          }
          return undefined;
        },
        authenticate: { realm: 'Bull Board' },
      });

      adminScope.addHook('onRequest', adminScope.basicAuth);
      await adminScope.register(serverAdapter.registerPlugin(), {
        prefix: '/admin/queues',
      });
    });

    fastify.log.info('BullMQ Queues initialized and Bull Board registered at /admin/queues');

    // On close hook: close all queues and disconnect Redis
    fastify.addHook('onClose', async () => {
      fastify.log.info('Closing BullMQ queues and connection...');
      await Promise.all(Object.values(queues).map((queue) => queue.close()));
      await redisClient.quit();
    });
  } catch (error) {
    fastify.log.warn({ err: error }, 'BullMQ disabled — Redis not available');
    fastify.decorate('queues', null);
  }
};

export default fp(queuesPlugin, {
  name: 'queues-plugin',
  dependencies: ['redis-plugin'],
});
