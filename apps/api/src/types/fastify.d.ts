import { ServerToClientEvents } from '@quant-os/shared-types';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { Server } from 'socket.io';

import { db } from '../db/client';
import { AuthUser } from '../services/auth/auth.service';
import { Config } from '../config';

declare module 'fastify' {
  interface FastifyInstance {
    db: typeof db;
    redis: Redis | null;
    queues: {
      backtest: Queue;
      healthRecalc: Queue;
      exitValidation: Queue;
      skipValidation: Queue;
      signalExpiry: Queue;
      aiAnalysis: Queue;
      aiInsights: Queue;
      expiryWarning: Queue;
    } | null;
    io: Server<Record<string, never>, ServerToClientEvents>;
    /** Validated environment config */
    config: Config;
    /** Prehandler that validates the Bearer access token and populates request.user */
    authenticate: (
      request: import('fastify').FastifyRequest,
      reply: import('fastify').FastifyReply
    ) => Promise<void>;
    /** Returns a preHandler that enforces role-based access control */
    requireRole: (
      ...roles: Array<'admin' | 'editor' | 'viewer'>
    ) => (
      request: import('fastify').FastifyRequest,
      reply: import('fastify').FastifyReply
    ) => Promise<void>;
    /** Basic auth preHandler (provided by @fastify/basic-auth) */
    basicAuth: (
      request: import('fastify').FastifyRequest,
      reply: import('fastify').FastifyReply
    ) => Promise<void>;
  }

  interface FastifyRequest {
    /** Populated by the authenticate preHandler after token validation */
    user?: AuthUser;
    /** Parsed HTTP-only cookies (provided by @fastify/cookie) */
    cookies: Record<string, string | undefined>;
  }
}
