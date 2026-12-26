import { timingSafeEqual } from 'crypto';

import { ApiResponse } from '@quant-os/shared-types';
import { and, count, eq, max, sql } from 'drizzle-orm';
import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { config } from '../../config';
import { marketData } from '../../db/schema';

/**
 * Market data ingest — push endpoint for external candle feeders.
 *
 * Used by the MT5 bridge (apps/mt5-bridge), which runs on a Windows machine
 * next to the MetaTrader 5 terminal and cannot reach Postgres directly.
 *
 * These routes are registered as their own plugin (no JWT hook) and are
 * authenticated with the shared x-internal-key header, the same way the
 * quant scheduler calls POST /signals/expire-stale.
 */

const MAX_CANDLES_PER_REQUEST = 2000;

const PairSchema = z
  .string()
  .min(2)
  .max(20)
  .regex(/^[A-Z0-9._-]+$/, 'Invalid pair');

const TimeframeSchema = z.enum(['1m', '5m', '15m', '1h', '4h', '1d', '1w']);

const CandleSchema = z
  .object({
    // ISO-8601 string or epoch seconds, always UTC
    time: z.union([z.string().datetime({ offset: true }), z.number().int().positive()]),
    open: z.number().positive().finite(),
    high: z.number().positive().finite(),
    low: z.number().positive().finite(),
    close: z.number().positive().finite(),
    volume: z.number().nonnegative().finite().default(0),
  })
  .refine((c) => c.high >= c.low && c.high >= c.open && c.high >= c.close, {
    message: 'high must be the highest price of the candle',
  })
  .refine((c) => c.low <= c.open && c.low <= c.close, {
    message: 'low must be the lowest price of the candle',
  });

const IngestBody = z
  .object({
    pair: PairSchema,
    timeframe: TimeframeSchema,
    source: z.string().max(30).optional(),
    candles: z.array(CandleSchema).min(1).max(MAX_CANDLES_PER_REQUEST),
  })
  .strict();

const LatestQuery = z.object({
  pair: PairSchema,
  timeframe: TimeframeSchema,
});

type IngestResult = { pair: string; timeframe: string; received: number; written: number };
type LatestResult = { pair: string; timeframe: string; latest: string | null; count: number };

function hasValidInternalKey(request: FastifyRequest): boolean {
  const provided = request.headers['x-internal-key'];
  if (typeof provided !== 'string') return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(config.INTERNAL_API_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}

function unauthorized(request: FastifyRequest, reply: FastifyReply): ApiResponse<null> {
  reply.status(401);
  return { success: false, data: null, error: 'UNAUTHORIZED', requestId: request.id };
}

function badRequest(
  request: FastifyRequest,
  reply: FastifyReply,
  error: z.ZodError
): ApiResponse<null> {
  const first = error.issues[0];
  reply.status(400);
  return {
    success: false,
    data: null,
    error: first ? `${first.path.join('.')}: ${first.message}` : 'Invalid request',
    requestId: request.id,
  };
}

export const marketDataIngestRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  // POST /api/market-data/ingest — upsert a batch of candles for one pair/timeframe.
  // Existing rows are overwritten so a feeder can correct a candle it sent earlier.
  app.post<{ Reply: ApiResponse<IngestResult | null> }>(
    '/ingest',
    {
      // Backfills send many batches in a row; the key check is the gate here.
      config: { rateLimit: false },
      bodyLimit: 2 * 1024 * 1024,
    },
    async (request, reply) => {
      if (!hasValidInternalKey(request)) return unauthorized(request, reply);

      const parsed = IngestBody.safeParse(request.body);
      if (!parsed.success) return badRequest(request, reply, parsed.error);
      const { pair, timeframe, source, candles } = parsed.data;

      // De-duplicate on time (last one wins) — Postgres rejects an upsert that
      // touches the same row twice in a single statement.
      const byTime = new Map<number, typeof marketData.$inferInsert>();
      for (const c of candles) {
        const time = typeof c.time === 'number' ? new Date(c.time * 1000) : new Date(c.time);
        byTime.set(time.getTime(), {
          time,
          pair,
          timeframe,
          open: String(c.open),
          high: String(c.high),
          low: String(c.low),
          close: String(c.close),
          volume: String(c.volume),
        });
      }
      const rows = [...byTime.values()];

      await app.db
        .insert(marketData)
        .values(rows)
        .onConflictDoUpdate({
          target: [marketData.time, marketData.pair, marketData.timeframe],
          set: {
            open: sql`excluded.open`,
            high: sql`excluded.high`,
            low: sql`excluded.low`,
            close: sql`excluded.close`,
            volume: sql`excluded.volume`,
          },
        });

      request.log.info(
        { action: 'market_data_ingest', pair, timeframe, source, written: rows.length },
        `Ingested ${rows.length} ${pair} ${timeframe} candles`
      );

      return {
        success: true,
        data: { pair, timeframe, received: candles.length, written: rows.length },
        requestId: request.id,
      };
    }
  );

  // GET /api/market-data/ingest/latest?pair=XAUUSD&timeframe=1h
  // Lets a feeder resume from the last stored candle instead of re-sending history.
  app.get<{ Reply: ApiResponse<LatestResult | null> }>(
    '/ingest/latest',
    { config: { rateLimit: false } },
    async (request, reply) => {
      if (!hasValidInternalKey(request)) return unauthorized(request, reply);

      const parsed = LatestQuery.safeParse(request.query);
      if (!parsed.success) return badRequest(request, reply, parsed.error);
      const { pair, timeframe } = parsed.data;

      const [row] = await app.db
        .select({ latest: max(marketData.time), count: count() })
        .from(marketData)
        .where(and(eq(marketData.pair, pair), eq(marketData.timeframe, timeframe)));

      return {
        success: true,
        data: {
          pair,
          timeframe,
          latest: row?.latest ? row.latest.toISOString() : null,
          count: Number(row?.count ?? 0),
        },
        requestId: request.id,
      };
    }
  );
};

export default marketDataIngestRoutes;
