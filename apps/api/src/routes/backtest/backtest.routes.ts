import { ApiResponse } from '@quant-os/shared-types';
import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { config } from '../../config';

const BacktestRunBody = z.object({
  strategy_id: z.string(),
  pair: z.string().min(1),
  start_date: z.string(),
  end_date: z.string(),
  timeframe: z.string().default('1h'),
  initial_capital: z.number().positive().default(10_000),
  risk_per_trade: z.number().positive().default(0.01),
  simulated_spread_pct: z.number().nonnegative().default(0.0002),
  simulated_slippage_pct: z.number().nonnegative().default(0.0001),
  expiry_candles: z.number().int().positive().default(48),
});

type BacktestRunBodyType = z.infer<typeof BacktestRunBody>;

const ParamsWithJobId = z.object({
  jobId: z.string().min(1),
});

type ParamsWithJobIdType = z.infer<typeof ParamsWithJobId>;

const QUANT_TIMEOUT_MS = 30_000;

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

async function proxyGet(
  targetUrl: string,
  request: FastifyRequest,
  reply: FastifyReply,
  action: string
): Promise<ApiResponse<unknown>> {
  try {
    const response = await fetchWithTimeout(targetUrl, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
    });

    let payload: unknown;
    const text = await response.text();
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = text;
    }

    if (!response.ok) {
      request.log.warn(
        { action: `${action}_error`, status: response.status, body: payload },
        'Quant engine returned a non-OK response'
      );
      reply.status(response.status);
      return {
        success: false,
        data: null,
        error: typeof payload === 'string'
          ? payload
          : (payload as { detail?: string } | null)?.detail ?? `Quant engine error: HTTP ${response.status}`,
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

/**
 * Backtest pipeline proxy.
 *
 * All four endpoints are thin proxies that forward to the Python quant
 * engine (FastAPI) under {QUANT_ENGINE_URL}/backtest/*. The proxy enforces:
 *  - JWT authentication on every route (same as the rest of the API)
 *  - A 30s timeout per call (backtests are slow but progress is polled
 *    separately so a single HTTP request should never need to hang forever)
 *  - Consistent ApiResponse<T> envelope shape used by the web hooks
 *  - Reliable error mapping (502 for engine offline, 504 for timeout)
 */
export const backtestRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  // All backtest routes require authentication
  app.addHook('preHandler', app.authenticate);

  // POST /api/backtest/run → quant engine /backtest/run
  app.post<{ Body: BacktestRunBodyType; Reply: ApiResponse<unknown> }>(
    '/run',
    async (request, reply) => {
      try {
        const body = BacktestRunBody.parse(request.body);
        request.log.info(
          { action: 'proxy_backtest_run', strategyId: body.strategy_id, pair: body.pair },
          'Forwarding backtest job submission to quant engine'
        );

        const targetUrl = `${config.QUANT_ENGINE_URL}/backtest/run`;
        const response = await fetchWithTimeout(targetUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });

        const text = await response.text();
        let payload: unknown;
        try {
          payload = text ? JSON.parse(text) : null;
        } catch {
          payload = text;
        }

        if (!response.ok) {
          request.log.warn(
            { action: 'proxy_backtest_run_error', status: response.status, body: payload },
            'Quant engine rejected backtest submission'
          );
          reply.status(response.status);
          return {
            success: false,
            data: null,
            error: typeof payload === 'string'
              ? payload
              : (payload as { detail?: string } | null)?.detail ?? `Quant engine error: HTTP ${response.status}`,
            requestId: request.id,
          };
        }

        return {
          success: true,
          data: payload,
          requestId: request.id,
        };
      } catch (error: unknown) {
        if (error instanceof z.ZodError) {
          reply.status(400);
          return {
            success: false,
            data: null,
            error: 'Invalid backtest request body',
            requestId: request.id,
          };
        }
        const isAbort = error instanceof Error && error.name === 'AbortError';
        const message = isAbort
          ? `Quant engine request timed out after ${QUANT_TIMEOUT_MS}ms`
          : error instanceof Error ? error.message : 'Failed to submit backtest job';
        request.log.error({ err: error }, 'Failed to start backtest via proxy');
        reply.status(isAbort ? 504 : 502);
        return {
          success: false,
          data: null,
          error: message,
          requestId: request.id,
        };
      }
    }
  );

  // GET /api/backtest/status/:jobId → quant engine /backtest/:jobId
  app.get<{ Params: ParamsWithJobIdType; Reply: ApiResponse<unknown> }>(
    '/status/:jobId',
    async (request, reply) => {
      const { jobId } = ParamsWithJobId.parse(request.params);
      const targetUrl = `${config.QUANT_ENGINE_URL}/backtest/${encodeURIComponent(jobId)}`;
      return proxyGet(targetUrl, request, reply, 'proxy_backtest_status');
    }
  );

  // GET /api/backtest/report/:jobId → quant engine /backtest/:jobId/report
  app.get<{ Params: ParamsWithJobIdType; Reply: ApiResponse<unknown> }>(
    '/report/:jobId',
    async (request, reply) => {
      const { jobId } = ParamsWithJobId.parse(request.params);
      const targetUrl = `${config.QUANT_ENGINE_URL}/backtest/${encodeURIComponent(jobId)}/report`;
      return proxyGet(targetUrl, request, reply, 'proxy_backtest_report');
    }
  );

  // GET /api/backtest/trades/:jobId → quant engine /backtest/:jobId/trades
  app.get<{ Params: ParamsWithJobIdType; Reply: ApiResponse<unknown> }>(
    '/trades/:jobId',
    async (request, reply) => {
      const { jobId } = ParamsWithJobId.parse(request.params);
      const targetUrl = `${config.QUANT_ENGINE_URL}/backtest/${encodeURIComponent(jobId)}/trades`;
      return proxyGet(targetUrl, request, reply, 'proxy_backtest_trades');
    }
  );

  // GET /api/backtest/:jobId → alias for /status/:jobId (kept for backwards
  // compatibility with the legacy hook in case anything else still uses it)
  app.get<{ Params: ParamsWithJobIdType; Reply: ApiResponse<unknown> }>(
    '/:jobId',
    async (request, reply) => {
      const { jobId } = ParamsWithJobId.parse(request.params);
      const targetUrl = `${config.QUANT_ENGINE_URL}/backtest/${encodeURIComponent(jobId)}`;
      return proxyGet(targetUrl, request, reply, 'proxy_backtest_status_legacy');
    }
  );
};

export default backtestRoutes;
