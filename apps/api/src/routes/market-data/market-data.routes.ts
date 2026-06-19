import { ApiResponse } from '@quant-os/shared-types';
import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { config } from '../../config';

const QUANT_TIMEOUT_MS = 30_000;

const SyncBody = z
  .object({
    asset_classes: z.array(z.string().min(1)).optional(),
    pairs: z.array(z.string().min(1)).optional(),
    timeframes: z.array(z.string().min(1)).optional(),
    years_back: z.number().int().positive().max(20).optional().default(10),
  })
  .strict();

type SyncBodyType = z.infer<typeof SyncBody>;

const OhlcvQuery = z.object({
  symbol: z.string().min(1).optional(),
  timeframe: z.string().min(1).optional(),
  from_date: z.string().optional(),
  to_date: z.string().optional(),
  limit: z.coerce.number().int().positive().max(5000).optional(),
});

type OhlcvQueryType = z.infer<typeof OhlcvQuery>;

const CoverageQuery = z.object({
  pairs: z.string().optional(),
  timeframes: z.string().optional(),
});

type CoverageQueryType = z.infer<typeof CoverageQuery>;

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = QUANT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readJsonOrText(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function proxyJson(
  targetUrl: string,
  request: FastifyRequest,
  reply: FastifyReply,
  init: RequestInit,
  action: string
): Promise<ApiResponse<unknown>> {
  try {
    const response = await fetchWithTimeout(targetUrl, init);
    const payload = await readJsonOrText(response);

    if (!response.ok) {
      request.log.warn(
        { action: `${action}_error`, status: response.status, body: payload },
        'Quant engine returned a non-OK response'
      );
      reply.status(response.status);
      return {
        success: false,
        data: null,
        error:
          typeof payload === 'string'
            ? payload
            : (payload as { detail?: string } | null)?.detail ??
              `Quant engine error: HTTP ${response.status}`,
        requestId: request.id,
      };
    }

    return {
      success: true,
      data: payload,
      requestId: request.id,
    };
  } catch (error: unknown) {
    const isAbort = error instanceof Error && error.name === 'AbortError';
    const message = isAbort
      ? `Quant engine request timed out after ${QUANT_TIMEOUT_MS}ms`
      : error instanceof Error ? error.message : 'Failed to reach quant engine';
    request.log.error({ err: error, action: `${action}_failure` }, message);
    reply.status(isAbort ? 504 : 502);
    return {
      success: false,
      data: null,
      error: message,
      requestId: request.id,
    };
  }
}

function buildQueryString(params: Record<string, string | number | undefined>): string {
  const entries = Object.entries(params).filter(
    (entry): entry is [string, string | number] => entry[1] !== undefined && entry[1] !== '',
  );
  if (entries.length === 0) return '';
  const qs = new URLSearchParams();
  for (const [k, v] of entries) qs.set(k, String(v));
  return `?${qs.toString()}`;
}

/**
 * Market data proxy.
 *
 * The Python quant engine exposes the canonical data sync / coverage / OHLCV
 * endpoints under /market-data/*. This module forwards every call through
 * the Node API so that:
 *  - Frontend traffic stays on the single /api/* origin
 *  - JWT auth is enforced centrally
 *  - We can shape payloads / log / surface metrics in one place
 */
export const marketDataRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  app.addHook('preHandler', app.authenticate);

  // POST /api/market-data/sync → engine /market-data/sync
  // Body shape (per FE contract):
  //   { asset_classes?: string[], pairs?: string[], timeframes?: string[], years_back?: number }
  // Translated to query params when calling the engine.
  app.post<{ Body: SyncBodyType; Reply: ApiResponse<unknown> }>(
    '/sync',
    async (request, reply) => {
      let body: SyncBodyType;
      try {
        body = SyncBody.parse(request.body ?? {});
      } catch (e) {
        if (e instanceof z.ZodError) {
          reply.status(400);
          return {
            success: false,
            data: null,
            error: 'Invalid sync request body',
            requestId: request.id,
          };
        }
        throw e;
      }

      const qs = buildQueryString({
        asset_classes: body.asset_classes?.join(','),
        pairs: body.pairs?.join(','),
        timeframes: body.timeframes?.join(','),
        years_back: body.years_back,
      });

      request.log.info(
        {
          action: 'proxy_market_data_sync',
          asset_classes: body.asset_classes,
          pairs: body.pairs,
          timeframes: body.timeframes,
          years_back: body.years_back,
        },
        'Forwarding sync trigger to quant engine',
      );

      const targetUrl = `${config.QUANT_ENGINE_URL}/market-data/sync${qs}`;
      return proxyJson(
        targetUrl,
        request,
        reply,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        },
        'proxy_market_data_sync',
      );
    },
  );

  // GET /api/market-data/sync/status → engine /market-data/sync/status
  app.get('/sync/status', async (request, reply) => {
    const targetUrl = `${config.QUANT_ENGINE_URL}/market-data/sync/status`;
    return proxyJson(
      targetUrl,
      request,
      reply,
      {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      },
      'proxy_market_data_sync_status',
    );
  });

  // GET /api/market-data/coverage → engine /market-data/coverage
  // Optional passthrough query: ?pairs=BTCUSDT,ETHUSDT&timeframes=1h,1d
  app.get<{ Querystring: CoverageQueryType; Reply: ApiResponse<unknown> }>(
    '/coverage',
    async (request, reply) => {
      const query = CoverageQuery.parse(request.query ?? {});
      const qs = buildQueryString({
        pairs: query.pairs,
        timeframes: query.timeframes,
      });
      const targetUrl = `${config.QUANT_ENGINE_URL}/market-data/coverage${qs}`;
      return proxyJson(
        targetUrl,
        request,
        reply,
        {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
        },
        'proxy_market_data_coverage',
      );
    },
  );

  // GET /api/market-data/ohlcv/:symbol → engine /market-data/ohlcv/:symbol
  app.get<{
    Params: { symbol: string };
    Querystring: OhlcvQueryType;
    Reply: ApiResponse<unknown>;
  }>('/ohlcv/:symbol', async (request, reply) => {
    const symbol = z
      .string()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9/_-]+$/, 'Invalid symbol')
      .parse(request.params.symbol);
    const query = OhlcvQuery.parse(request.query ?? {});
    const qs = buildQueryString({
      timeframe: query.timeframe,
      from_date: query.from_date,
      to_date: query.to_date,
      limit: query.limit,
    });
    const targetUrl = `${config.QUANT_ENGINE_URL}/market-data/ohlcv/${encodeURIComponent(symbol)}${qs}`;
    return proxyJson(
      targetUrl,
      request,
      reply,
      {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      },
      'proxy_market_data_ohlcv',
    );
  });
};

export default marketDataRoutes;
