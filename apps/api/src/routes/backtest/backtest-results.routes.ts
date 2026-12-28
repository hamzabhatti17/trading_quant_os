import { ApiResponse, AssetClass } from '@quant-os/shared-types';
import { and, eq, isNotNull } from 'drizzle-orm';
import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { z } from 'zod';

import { backtestRuns, signals, strategies } from '../../db/schema';
import { hasValidInternalKey } from '../../utils/internal-auth';
import { AppError } from '../../utils/typed-errors';

/**
 * Finished backtests from the quant engine.
 *
 * Its own plugin (no JWT hook), authenticated with x-internal-key: a stored
 * verdict opens the promotion gate, so no dashboard user may write one.
 */

const TradeSchema = z.object({
  entry_time: z.string().datetime({ offset: true }),
  exit_time: z.string().datetime({ offset: true }),
  entry_price: z.number(),
  sl_price: z.number(),
  tp_price: z.number(),
  planned_rr: z.number(),
  pnl_r: z.number(),
  max_favorable_r: z.number(),
  max_adverse_r: z.number(),
  session: z.string(),
  market_regime: z.string(),
  htf_bias: z.string(),
}).passthrough();

const ResultBody = z.object({
  id: z.string().uuid(),
  settings_hash: z.string().length(64),
  asset_class: z.nativeEnum(AssetClass),
  report: z.object({
    strategy_id: z.string().uuid(),
    pair: z.string().min(1).max(20),
    total_trades: z.number().int().nonnegative(),
    win_rate: z.number().min(0).max(1),
    initial_capital: z.number(),
    risk_per_trade: z.number(),
    official: z.boolean(),
    verdict: z.object({ passed: z.boolean() }).passthrough(),
  }).passthrough(),
  trades: z.array(TradeSchema).max(1000),
});

const INSERT_CHUNK = 500;

export const backtestResultsRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  app.post<{ Reply: ApiResponse<{ id: string } | null> }>(
    '/results',
    { bodyLimit: 10 * 1024 * 1024 },
    async (request, reply) => {
      if (!hasValidInternalKey(request)) {
        reply.status(401);
        return { success: false, data: null, error: 'UNAUTHORIZED', requestId: request.id };
      }
      const { id, settings_hash, asset_class, report, trades } = ResultBody.parse(request.body);

      const [strategy] = await app.db
        .select({ version: strategies.version, expiry: strategies.signal_expiry_minutes })
        .from(strategies)
        .where(eq(strategies.id, report.strategy_id));
      if (!strategy) throw AppError.notFound('Strategy', report.strategy_id);

      await app.db.transaction(async (tx) => {
        const inserted = await tx
          .insert(backtestRuns)
          .values({
            id,
            strategy_id: report.strategy_id,
            pair: report.pair,
            settings_hash,
            official: report.official,
            passed: report.official && report.verdict.passed,
            total_trades: report.total_trades,
            win_rate: report.win_rate.toFixed(4),
            report,
            trades,
          })
          .onConflictDoNothing()
          .returning({ id: backtestRuns.id });
        // The engine retries when an answer is lost; the first attempt already counted.
        if (inserted.length === 0 || !report.official) return;

        // Charts and strategy health read backtest trades from `signals`.
        // Keep only the newest run's, or every re-run would add duplicates.
        await tx
          .delete(signals)
          .where(
            and(
              eq(signals.strategy_id, report.strategy_id),
              eq(signals.pair, report.pair),
              eq(signals.type, 'backtest'),
              isNotNull(signals.backtest_run_id)
            )
          );
        const rows = trades.map((t): typeof signals.$inferInsert => {
          const won = t.pnl_r > 0;
          return {
            strategy_id: report.strategy_id,
            strategy_version: strategy.version,
            backtest_run_id: id,
            asset_class,
            pair: report.pair,
            type: 'backtest',
            status: won ? 'closed_win' : 'closed_loss',
            outcome: won ? 'win' : 'loss',
            entry_price: String(t.entry_price),
            sl_price: String(t.sl_price),
            tp_price: String(t.tp_price),
            planned_rr: String(t.planned_rr),
            actual_rr: String(t.pnl_r),
            actual_pnl: (t.pnl_r * report.risk_per_trade * report.initial_capital).toFixed(8),
            max_favorable_r: String(t.max_favorable_r),
            max_adverse_r: String(t.max_adverse_r),
            expiry_minutes: strategy.expiry,
            session: t.session,
            market_regime: t.market_regime,
            htf_bias: t.htf_bias,
            triggered_at: new Date(t.entry_time),
            executed_at: new Date(t.entry_time),
            closed_at: new Date(t.exit_time),
          };
        });
        for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
          await tx.insert(signals).values(rows.slice(i, i + INSERT_CHUNK));
        }
      });

      request.log.info(
        { runId: id, strategyId: report.strategy_id, pair: report.pair, passed: report.verdict.passed },
        'Stored backtest result'
      );
      return { success: true, data: { id }, requestId: request.id };
    }
  );
};
