import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import Redis from 'ioredis';

import { config } from '../config';

const redisPlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  let redis: Redis | null = null;
  const isUpstash = config.REDIS_URL && config.REDIS_URL.startsWith('rediss://');
  const isLocal = config.REDIS_URL && config.REDIS_URL.startsWith('redis://');

  try {
    if (isUpstash) {
      redis = new Redis(config.REDIS_URL, {
        tls: {},
        lazyConnect: true,
        maxRetriesPerRequest: 3,
      });
    } else if (isLocal) {
      redis = new Redis(config.REDIS_URL, {
        maxRetriesPerRequest: null,
      });
    } else {
      throw new Error(`Invalid or missing REDIS_URL: ${config.REDIS_URL}`);
    }

    // Ping test on startup
    await redis.ping();
    fastify.log.info('Redis connected successfully');
    fastify.decorate('redis', redis);
  } catch (error) {
    fastify.log.warn('Redis unavailable — queues and caching disabled');
    if (redis) {
      try {
        redis.disconnect();
      } catch {}
    }
    fastify.decorate('redis', null);
  }

  // On close hook: redis.quit()
  fastify.addHook('onClose', async () => {
    if (fastify.redis) {
      fastify.log.info('Disconnecting from Redis...');
      await fastify.redis.quit();
    }
  });
};

export default fp(redisPlugin, { name: 'redis-plugin' });
