import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastify from 'fastify';
import Redis from 'ioredis';

import fp from 'fastify-plugin';
import { DatabaseError } from 'pg';

import { config } from './config';
import authPlugin from './plugins/auth.plugin';
import dbPlugin from './plugins/db.plugin';
import errorHandlerPlugin from './plugins/error-handler.plugin';
import metricsPlugin from './plugins/metrics.plugin';
import queuesPlugin from './plugins/queues.plugin';
import redisPlugin from './plugins/redis.plugin';
import requestLoggerPlugin from './plugins/request-logger.plugin';
import socketPlugin from './plugins/socket.plugin';
import { registerRoutes } from './routes';
import { logger } from './utils/logger';

async function canConnectToRedis(): Promise<boolean> {
  logger.info({ redisUrl: config.REDIS_URL }, 'Checking Redis connection...');
  return new Promise<boolean>((resolve) => {
    let resolved = false;
    const redis = new Redis(config.REDIS_URL, {
      connectTimeout: 3000,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null, // disable reconnect retries
    });

    const cleanup = (result: boolean, err?: unknown) => {
      if (resolved) return;
      resolved = true;
      if (err) logger.error({ err }, 'Redis connection check failed');
      redis.disconnect();
      resolve(result);
    };

    redis.once('ready', () => cleanup(true));
    redis.once('error', (err) => cleanup(false, err));

    // Hard timeout fallback in case neither event fires
    setTimeout(() => cleanup(false), 4000);
  });
}

export async function createApp() {
  const app = fastify({
    loggerInstance: logger,
    requestIdHeader: 'x-request-id',
    trustProxy: true,
  });

  // 2. Register core plugins
  await app.register(cors, {
    origin: (origin, cb) => {
      // Allow requests with no origin (like mobile apps, curl, or postman)
      if (!origin) {
        cb(null, true);
        return;
      }
      try {
        const url = new URL(origin);
        if (
          config.CORS_ORIGINS.includes(origin) ||
          url.hostname === 'localhost' ||
          url.hostname === '127.0.0.1'
        ) {
          cb(null, true);
          return;
        }
      } catch (err) {
        // Fallback if origin is not a valid URL
      }
      cb(new Error('Not allowed by CORS'), false);
    },
    methods: ['GET', 'PUT', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-request-id'],
    credentials: true,
  });
  await app.register(helmet);
  await app.register(compress);
  await app.register(rateLimit, {
    // Per client. One open dashboard page polls up to ~40 times a minute.
    max: 300,
    timeWindow: '1 minute',
  });

  // The web and mobile clients label every request as JSON, also a POST without a
  // body (session refresh, logout, paper trading start/stop). Fastify's own parser
  // rejects those, so treat an empty body as no body.
  const parseJson = app.getDefaultJsonParser('error', 'error');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (body === '') {
      done(null, undefined);
    } else {
      parseJson(request, body as string, done);
    }
  });

  // Register cookie plugin for HTTP-only refresh token handling
  await app.register(cookie);

  // 3. Register plugins in order: request-logger, error-handler, db, optional redis, queues, socket
  await app.register(requestLoggerPlugin);
  await app.register(errorHandlerPlugin);
  await app.register(dbPlugin);

  if (await canConnectToRedis()) {
    await app.register(redisPlugin);
    await app.register(queuesPlugin);
  } else {
    app.log.warn('Redis is not reachable; starting API without queues');
  }

  // Register socket server unconditionally (it falls back gracefully if Redis is not available)
  await app.register(socketPlugin);

  // Register auth plugin (decorates authenticate + requireRole before routes)
  await app.register(authPlugin);

  // Register metrics plugin to track requests and expose /metrics
  await app.register(metricsPlugin);

  // 4. Register routes at /api prefix
  await app.register(
    async (apiInstance) => {
      // Register internal api routes (this includes /api/health and
      // /api/system/* — see routes/system.routes.ts).
      await registerRoutes(apiInstance);
    },
    { prefix: '/api' }
  );

  return app;
}
export default createApp;
