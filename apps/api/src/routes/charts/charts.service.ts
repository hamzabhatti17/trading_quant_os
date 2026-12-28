import { Signal, SignalType } from '@quant-os/shared-types';
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { createHash } from 'crypto';
import Redis from 'ioredis';

import { config } from '../../config';
import { db } from '../../db/client';
import { signals } from '../../db/schema';
import { engineAuthHeaders } from '../../utils/quant-engine';
import { AppError, ErrorCode } from '../../utils/typed-errors';
import { mapSignalFromDb } from '../signals/signals.service';

export interface CandleData {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Market buys minus market sells; null where the source does not say. */
  delta?: number | null;
}

export interface SignalMarker {
  time: string;
  price: number;
  type: 'entry' | 'exit';
  color: string;
  label: string;
  signalId: string;
  direction?: 'long' | 'short';
}

export interface PriceLine {
  price: number;
  color: string;
  lineWidth: number;
  lineStyle: number;
  title: string;
  axisLabelVisible: boolean;
}

export interface ReplayData {
  signal: Signal;
  candles: CandleData[];
  markers: SignalMarker[];
  priceLines: PriceLine[];
}

interface QuantOHLCVResponse {
  symbol?: string;
  timeframe?: string;
  candles: CandleData[];
  count: number;
  error?: string;
}

const MAX_CANDLES = 5000;
const QUANT_FETCH_TIMEOUT_MS = 10_000;
const CHART_CACHE_TTL_SECONDS = 30;
const MARKERS_CACHE_TTL_SECONDS = 30;

export class ChartsService {
  private readonly quantUrl: string;

  constructor(
    private readonly dbClient: typeof db,
    private readonly redis?: Redis | null
  ) {
    this.quantUrl = config.QUANT_ENGINE_URL.replace(/\/$/, '');
  }

  private hashObject(obj: Record<string, unknown>): string {
    const sortedKeys = Object.keys(obj).sort();
    const sortedStr = JSON.stringify(obj, sortedKeys);
    return createHash('sha256').update(sortedStr).digest('hex');
  }

  /**
   * Fetch OHLCV candles for a symbol+timeframe by proxying the quant engine.
   * Quant engine reads from TimescaleDB (much faster than going through the
   * Node ORM).  Responses are cached in Redis for 30s because candle data
   * rarely changes within that window.
   */
  async getOHLCV(params: {
    symbol: string;
    timeframe: string;
    from?: string;
    to?: string;
    limit?: number;
  }): Promise<{ candles: CandleData[]; count: number }> {
    const limit = Math.min(MAX_CANDLES, params.limit ?? 500);

    const cacheKey = `chart:${params.symbol}:${params.timeframe}:${params.from ?? ''}:${params.to ?? ''}:${limit}`;
    if (this.redis) {
      try {
        const cached = await this.redis.get(cacheKey);
        if (cached) {
          return JSON.parse(cached);
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[ChartsService] Cache read failed in getOHLCV:', err);
      }
    }

    const url = new URL(`${this.quantUrl}/market-data/ohlcv/${encodeURIComponent(params.symbol)}`);
    if (params.timeframe) url.searchParams.set('timeframe', params.timeframe);
    if (params.from) url.searchParams.set('from_date', params.from);
    if (params.to) url.searchParams.set('to_date', params.to);
    url.searchParams.set('limit', String(limit));

    let resp: Response;
    try {
      resp = await fetch(url.toString(), {
        headers: engineAuthHeaders(),
        signal: AbortSignal.timeout(QUANT_FETCH_TIMEOUT_MS),
      });
    } catch (err) {
      throw new AppError(
        ErrorCode.QUANT_ENGINE_UNAVAILABLE,
        `Chart data unavailable: ${err instanceof Error ? err.message : 'request failed'}`,
        503
      );
    }

    if (!resp.ok) {
      throw new AppError(
        ErrorCode.QUANT_ENGINE_UNAVAILABLE,
        `Chart data unavailable (status ${resp.status})`,
        503
      );
    }

    const body = (await resp.json()) as QuantOHLCVResponse;
    if (body.error) {
      throw new AppError(ErrorCode.QUANT_ENGINE_UNAVAILABLE, body.error, 503);
    }

    const result = {
      candles: body.candles ?? [],
      count: body.count ?? (body.candles?.length ?? 0),
    };

    if (this.redis) {
      try {
        await this.redis.setex(cacheKey, CHART_CACHE_TTL_SECONDS, JSON.stringify(result));
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[ChartsService] Cache write failed in getOHLCV:', err);
      }
    }

    return result;
  }

  /**
   * Fetch signal markers for a pair so they can be overlaid on a chart.
   * Returns up to 500 markers (entry + exit per signal) sorted by trigger time.
   */
  async getSignalMarkersForPair(params: {
    symbol: string;
    from?: string;
    to?: string;
    strategyId?: string;
    signalType?: SignalType | string;
  }): Promise<SignalMarker[]> {
    const filterKey = this.hashObject({
      symbol: params.symbol,
      from: params.from ?? '',
      to: params.to ?? '',
      strategyId: params.strategyId ?? '',
      signalType: params.signalType ?? '',
    });
    const cacheKey = `chart-markers:${filterKey}`;

    if (this.redis) {
      try {
        const cached = await this.redis.get(cacheKey);
        if (cached) {
          return JSON.parse(cached);
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[ChartsService] Cache read failed in getSignalMarkersForPair:', err);
      }
    }

    const conditions = [eq(signals.pair, params.symbol)];
    if (params.from) {
      conditions.push(gte(signals.triggered_at, new Date(params.from)));
    }
    if (params.to) {
      conditions.push(lte(signals.triggered_at, new Date(params.to)));
    }
    if (params.strategyId) {
      conditions.push(eq(signals.strategy_id, params.strategyId));
    }
    if (params.signalType) {
      conditions.push(eq(signals.type, params.signalType as typeof signals.$inferInsert['type']));
    }

    const rows = await this.dbClient
      .select()
      .from(signals)
      .where(and(...conditions))
      .orderBy(desc(signals.triggered_at))
      .limit(500);

    const markers = rows
      .map(mapSignalFromDb)
      .flatMap((signal) => this.buildMarkersForSignal(signal));

    // Sort chronologically for chart consumption (lightweight-charts needs sorted markers)
    markers.sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());

    if (this.redis) {
      try {
        await this.redis.setex(cacheKey, MARKERS_CACHE_TTL_SECONDS, JSON.stringify(markers));
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[ChartsService] Cache write failed in getSignalMarkersForPair:', err);
      }
    }

    return markers;
  }

  /**
   * Build entry / exit markers for a single signal.
   * SL / TP are returned as priceLines (in getReplayData), not markers,
   * so they render as horizontal lines on the price axis.
   */
  private buildMarkersForSignal(signal: Signal): SignalMarker[] {
    const markers: SignalMarker[] = [];

    if (signal.triggered_at) {
      markers.push({
        time: signal.triggered_at,
        price: signal.entry_price,
        type: 'entry',
        color: signal.direction === 'long' ? '#3FB950' : '#F78166',
        label: `${signal.direction === 'long' ? '▲' : '▼'} ${signal.pair} 1:${(signal.planned_rr ?? 0).toFixed(1)}`,
        signalId: signal.id,
        direction: signal.direction,
      });
    }

    if (signal.closed_at && signal.outcome) {
      const color =
        signal.outcome === 'win'
          ? '#3FB950'
          : signal.outcome === 'loss'
          ? '#F78166'
          : '#8B949E';

      const label =
        signal.outcome === 'win' ? '✓ TP' : signal.outcome === 'loss' ? '✗ SL' : '→ Exit';

      const exitPrice =
        signal.early_exit_price ??
        (signal.outcome === 'win'
          ? signal.tp_price
          : signal.outcome === 'loss'
          ? signal.sl_price
          : signal.entry_price);

      markers.push({
        time: signal.closed_at,
        price: exitPrice,
        type: 'exit',
        color,
        label,
        signalId: signal.id,
        direction: signal.direction,
      });
    }

    return markers;
  }

  /**
   * Returns candles + signal metadata for trade replay.
   * Loads candles from 48h before signal trigger to (closed_at + 24h) or
   * 5 days after trigger (whichever applies).
   */
  async getReplayData(signalId: string): Promise<ReplayData> {
    const rows = await this.dbClient
      .select()
      .from(signals)
      .where(eq(signals.id, signalId))
      .limit(1);

    const dbSignal = rows[0];
    if (!dbSignal) {
      throw AppError.notFound('Signal', signalId);
    }

    const signal = mapSignalFromDb(dbSignal);

    const triggeredAt = new Date(signal.triggered_at);
    const closedAt = signal.closed_at ? new Date(signal.closed_at) : null;
    const from = new Date(triggeredAt.getTime() - 48 * 3_600_000).toISOString();
    const to = (closedAt
      ? new Date(closedAt.getTime() + 24 * 3_600_000)
      : new Date(triggeredAt.getTime() + 5 * 86_400_000)
    ).toISOString();

    const chartData = await this.getOHLCV({
      symbol: signal.pair,
      timeframe: '1h',
      from,
      to,
      limit: MAX_CANDLES,
    });

    const markers = this.buildMarkersForSignal(signal);

    const priceLines: PriceLine[] = [
      {
        price: signal.entry_price,
        color: '#58A6FF',
        lineWidth: 1,
        lineStyle: 2,
        title: 'Entry',
        axisLabelVisible: true,
      },
      {
        price: signal.sl_price,
        color: '#F78166',
        lineWidth: 1,
        lineStyle: 2,
        title: 'SL',
        axisLabelVisible: true,
      },
      {
        price: signal.tp_price,
        color: '#3FB950',
        lineWidth: 1,
        lineStyle: 2,
        title: 'TP',
        axisLabelVisible: true,
      },
    ];

    return {
      signal,
      candles: chartData.candles,
      markers,
      priceLines,
    };
  }
}
