import { ApiResponse } from '@quant-os/shared-types';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { z } from 'zod';

import { config } from '../../config';
import { backtestRuns, strategies } from '../../db/schema';
import { settingsHash } from '../../services/promotion-gate.service';
import { engineFetch, proxyJson, QUANT_TIMEOUT_MS } from '../../utils/quant-engine';
import { AppError } from '../../utils/typed-errors';

const IsoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const BacktestRunBody = z.object({
  strategy_id: z.string().uuid(),
  pair: z.string().min(1).max(20),
  start_date: IsoDay,
  end_date: IsoDay,
  initial_capital: z.number().positive().default(10_000),
  risk_per_trade: z.number().positive().max(0.1).default(0.01),
  // Compare against another market's costs. Such a run does not count for promotion.
  market: z.enum(['spot', 'futures_taker', 'futures_maker', 'cfd']).optional(),
}).refine((b) => b.start_date < b.end_date, { message: 'Start date must be before end date' });

type BacktestRunBodyType = z.infer<typeof BacktestRunBody>;

const ParamsWithJobId = z.object({
  jobId: z.string().uuid(),
});

const RunsQuery = z.object({ strategy_id: z.string().uuid() });

type ParamsWithJobIdType = z.infer<typeof ParamsWithJobId>;

/**
 * Backtest pipeline proxy.
 *
 * Jobs run in the Python quant engine (FastAPI) under
 * {QUANT_ENGINE_URL}/backtest/*. The strategy is read here and sent along, so
 * the engine tests exactly the settings that the stored hash stands for.
 * Finished runs are read from the database. The proxy enforces:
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

        const [strategy] = await request.server.db
          .select()
          .from(strategies)
          .where(and(eq(strategies.id, body.strategy_id), isNull(strategies.deleted_at)));
        if (!strategy) throw AppError.notFound('Strategy', body.strategy_id);

        const { strategy_id: _id, ...run } = body;
        const engineBody = {
          ...run,
          strategy: {
            id: strategy.id,
            name: strategy.name,
            rules_json: strategy.rules_json,
            min_rr_to_generate: Number(strategy.min_rr_to_generate),
            signal_expiry_minutes: strategy.signal_expiry_minutes,
            min_winrate: Number(strategy.min_winrate),
            min_profit_factor: Number(strategy.min_profit_factor),
            max_drawdown: Number(strategy.max_drawdown),
            settings_hash: settingsHash(strategy),
          },
        };

        const targetUrl = `${config.QUANT_ENGINE_URL}/backtest/run`;
        const response = await engineFetch(targetUrl, {
          method: 'POST',
          body: JSON.stringify(engineBody),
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
          // An engine 401 is our shared key being wrong, not an expired user session.
          reply.status(response.status === 401 ? 502 : response.status);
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
            error: 'VALIDATION_ERROR',
            message: error.issues[0]?.message ?? 'Invalid backtest request',
            requestId: request.id,
          };
        }
        if (error instanceof AppError) throw error;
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

  // GET /api/backtest/runs?strategy_id= → the newest stored runs of a strategy
  app.get<{ Reply: ApiResponse<unknown> }>('/runs', async (request) => {
    const { strategy_id } = RunsQuery.parse(request.query);
    const runs = await request.server.db
      .select({
        id: backtestRuns.id,
        pair: backtestRuns.pair,
        official: backtestRuns.official,
        passed: backtestRuns.passed,
        created_at: backtestRuns.created_at,
      })
      .from(backtestRuns)
      .where(eq(backtestRuns.strategy_id, strategy_id))
      .orderBy(desc(backtestRuns.created_at))
      .limit(50);
    return { success: true, data: runs, requestId: request.id };
  });

  // GET /api/backtest/status/:jobId → quant engine /backtest/:jobId
  app.get<{ Params: ParamsWithJobIdType; Reply: ApiResponse<unknown> }>(
    '/status/:jobId',
    async (request, reply) => {
      const { jobId } = ParamsWithJobId.parse(request.params);
      return proxyJson(`/backtest/${encodeURIComponent(jobId)}`, request, reply, 'GET', 'proxy_backtest_status');
    }
  );

  // GET /api/backtest/report/:jobId → quant engine /backtest/:jobId/report
  app.get<{ Params: ParamsWithJobIdType; Reply: ApiResponse<unknown> }>(
    '/report/:jobId',
    async (request, reply) => {
      const { jobId } = ParamsWithJobId.parse(request.params);
      const [run] = await request.server.db
        .select({ report: backtestRuns.report })
        .from(backtestRuns)
        .where(eq(backtestRuns.id, jobId));
      if (run) return { success: true, data: run.report, requestId: request.id };
      return proxyJson(`/backtest/${encodeURIComponent(jobId)}/report`, request, reply, 'GET', 'proxy_backtest_report');
    }
  );

  // GET /api/backtest/trades/:jobId → quant engine /backtest/:jobId/trades
  app.get<{ Params: ParamsWithJobIdType; Reply: ApiResponse<unknown> }>(
    '/trades/:jobId',
    async (request, reply) => {
      const { jobId } = ParamsWithJobId.parse(request.params);
      const [run] = await request.server.db
        .select({ trades: backtestRuns.trades })
        .from(backtestRuns)
        .where(eq(backtestRuns.id, jobId));
      if (run) return { success: true, data: run.trades, requestId: request.id };
      return proxyJson(`/backtest/${encodeURIComponent(jobId)}/trades`, request, reply, 'GET', 'proxy_backtest_trades');
    }
  );

  // GET /api/backtest/:jobId → alias for /status/:jobId (kept for backwards
  // compatibility with the legacy hook in case anything else still uses it)
  app.get<{ Params: ParamsWithJobIdType; Reply: ApiResponse<unknown> }>(
    '/:jobId',
    async (request, reply) => {
      const { jobId } = ParamsWithJobId.parse(request.params);
      return proxyJson(`/backtest/${encodeURIComponent(jobId)}`, request, reply, 'GET', 'proxy_backtest_status_legacy');
    }
  );
};

export default backtestRoutes;
