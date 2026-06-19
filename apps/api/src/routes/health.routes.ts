import { sql } from 'drizzle-orm';
import { FastifyInstance, FastifyPluginAsync, FastifyReply } from 'fastify';

import { config } from '../config';

const TIMEOUT_MS = 3_000;

async function withTimeout<T>(fn: () => Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let resolved = false;
    const timer = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        resolve(fallback);
      }
    }, ms);
    fn().then(
      (value) => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          resolve(value);
        }
      },
      () => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      },
    );
  });
}

async function fetchWithTimeout(
  url: string,
  ms: number,
): Promise<{ ok: boolean; latency_ms: number }> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
    });
    return { ok: res.ok, latency_ms: Date.now() - start };
  } catch {
    return { ok: false, latency_ms: Date.now() - start };
  } finally {
    clearTimeout(timer);
  }
}

interface HealthResponse {
  status: 'ok' | 'degraded';
  timestamp: string;
  env: string;
  version: string;
  services: {
    database: { connected: boolean; latency_ms: number };
    redis: { connected: boolean; latency_ms: number | null };
    quant_engine: { reachable: boolean; latency_ms: number | null };
    ai: { provider: string; enabled: boolean };
  };
  data_sources: {
    binance: { configured: boolean };
    oanda: { configured: boolean };
    yfinance: { configured: boolean };
  };
}

async function buildHealthResponse(app: FastifyInstance): Promise<HealthResponse> {
  const dbResult = await withTimeout(async () => {
    const start = Date.now();
    await app.db.execute(sql`SELECT 1`);
    return { connected: true, latency_ms: Date.now() - start };
  }, TIMEOUT_MS, { connected: false, latency_ms: -1 });

  const redisResult = app.redis
    ? await withTimeout(async () => {
        const start = Date.now();
        try {
          const pingRes = await app.redis!.ping();
          if (pingRes === 'PONG') {
            return { connected: true, latency_ms: Date.now() - start };
          }
          return { connected: false, latency_ms: Date.now() - start };
        } catch {
          return { connected: false, latency_ms: Date.now() - start };
        }
      }, TIMEOUT_MS, { connected: false, latency_ms: -1 })
    : { connected: false, latency_ms: null };

  const quantResult = await fetchWithTimeout(`${config.QUANT_ENGINE_URL}/health`, TIMEOUT_MS);

  const anyFailing =
    !dbResult.connected ||
    !redisResult.connected ||
    !quantResult.ok;

  return {
    status: anyFailing ? 'degraded' : 'ok',
    timestamp: new Date().toISOString(),
    env: config.NODE_ENV,
    version: '0.1.0',
    services: {
      database: { connected: dbResult.connected, latency_ms: dbResult.latency_ms },
      redis: { connected: redisResult.connected, latency_ms: redisResult.latency_ms },
      quant_engine: { reachable: quantResult.ok, latency_ms: quantResult.latency_ms },
      ai: { provider: config.AI_PRIMARY_PROVIDER, enabled: config.AI_ENABLED },
    },
    data_sources: {
      binance: { configured: true },
      oanda: { configured: !!config.OANDA_API_KEY && config.OANDA_API_KEY.length > 0 },
      yfinance: { configured: true },
    },
  };
}

/**
 * Public health endpoint. NOT authenticated so external monitors / load
 * balancers can hit it. For the authenticated variant see
 * `system.routes.ts` → `GET /system/health`.
 */
export const healthRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  app.get('/health', async (_request, reply: FastifyReply) => {
    const payload = await buildHealthResponse(app);
    // Per spec: never 500 on partial failure — return 200 with status: 'degraded'
    reply.status(200);
    return payload;
  });
};

export { buildHealthResponse };
export type { HealthResponse };
export default healthRoutes;
