import { FastifyInstance, FastifyPluginAsync, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';

import { config } from '../config';

// Extend FastifyRequest to carry timing and error metadata without `as any`
declare module 'fastify' {
  interface FastifyRequest {
    startTime?: number;
    rawError?: Error & { code?: string; stack?: string };
  }
}

const requestLoggerPlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  // Store the request start time
  fastify.addHook('onRequest', async (request: FastifyRequest) => {
    request.startTime = performance.now();
  });

  // Capture errors that occur during request execution
  fastify.addHook('onError', async (request: FastifyRequest, _reply, error) => {
    request.rawError = error;
  });

  // Log on every response
  fastify.addHook('onResponse', async (request: FastifyRequest, reply) => {
    const startTime = request.startTime ?? performance.now();
    const responseTime = Math.round(performance.now() - startTime);
    const method = request.method;
    const url = request.url;
    const statusCode = reply.statusCode;
    const requestId = request.id;
    const userAgent = request.headers['user-agent'] ?? 'unknown';

    interface LogPayload {
      method: string;
      url: string;
      statusCode: number;
      responseTime: number;
      requestId: string;
      userAgent: string;
      error?: {
        code: string;
        message: string;
        stack?: string;
      };
    }

    const logPayload: LogPayload = {
      method,
      url,
      statusCode,
      responseTime,
      requestId,
      userAgent,
    };

    const error = request.rawError;
    if (error) {
      logPayload.error = {
        code: error.code ?? error.name ?? 'INTERNAL_ERROR',
        message: error.message,
      };

      if (config.NODE_ENV === 'development' && error.stack) {
        logPayload.error.stack = error.stack;
      }
    }

    if (statusCode >= 500) {
      request.log.error(logPayload, `Request failed: ${method} ${url} - Status ${statusCode}`);
    } else {
      request.log.info(logPayload, `Request completed: ${method} ${url} - Status ${statusCode}`);
    }
  });
};

export default fp(requestLoggerPlugin, { name: 'request-logger-plugin' });
