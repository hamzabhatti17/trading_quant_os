import { ExitValidationJobData } from '@quant-os/shared-types';
import { ConnectionOptions, Job, Queue } from 'bullmq';
import { eq, and, gte, lte, asc } from 'drizzle-orm';
import Redis from 'ioredis';

import { config } from '../config';
import { signals, marketData, signalExitAnalysis } from '../db/schema';
import { logger } from '../utils/logger';

import { workerDb } from './db';

/**
 * Walk forward through OHLCV candles and determine:
 * - Whether TP was reached (and when)
 * - Whether SL was reached (and when)
 * - The maximum R achieved after exit (before any SL hit)
 */
function walkCandles(
  candles: Array<{ time: Date; high: string; low: string }>,
  entryPrice: number,
  slPrice: number,
  tpPrice: number,
  isLong: boolean
): {
  tpReached: boolean;
  slReached: boolean;
  tpCandleIndex: number | null;
  slCandleIndex: number | null;
  maxRAfterExit: number;
} {
  const risk = Math.abs(entryPrice - slPrice);
  let maxRAfterExit = 0;
  let tpReached = false;
  let slReached = false;
  let tpCandleIndex: number | null = null;
  let slCandleIndex: number | null = null;

  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i]!;
    const high = parseFloat(candle.high);
    const low = parseFloat(candle.low);

    if (isLong) {
      // Calculate current R at this candle's high (best case for long)
      const currentR = risk > 0 ? (high - entryPrice) / risk : 0;
      if (currentR > maxRAfterExit) {
        maxRAfterExit = currentR;
      }

      // Check TP hit
      if (!tpReached && high >= tpPrice) {
        tpReached = true;
        tpCandleIndex = i;
      }
      // Check SL hit
      if (!slReached && low <= slPrice) {
        slReached = true;
        slCandleIndex = i;
      }
    } else {
      // Short: best case is low going down
      const currentR = risk > 0 ? (entryPrice - low) / risk : 0;
      if (currentR > maxRAfterExit) {
        maxRAfterExit = currentR;
      }

      // Check TP hit (price goes down to TP for short)
      if (!tpReached && low <= tpPrice) {
        tpReached = true;
        tpCandleIndex = i;
      }
      // Check SL hit (price goes up to SL for short)
      if (!slReached && high >= slPrice) {
        slReached = true;
        slCandleIndex = i;
      }
    }

    // Stop tracking max R once SL is hit (can't go further)
    if (slReached && slCandleIndex !== null && i >= slCandleIndex) {
      break;
    }
  }

  return { tpReached, slReached, tpCandleIndex, slCandleIndex, maxRAfterExit };
}

export async function processExitValidation(job: Job<ExitValidationJobData>) {
  const { signalId, exitPrice } = job.data;
  logger.info({ jobId: job.id, signalId }, 'Starting exit validation job (V2)');

  // 1. Fetch signal from DB with all exit data
  const [signal] = await workerDb
    .select()
    .from(signals)
    .where(eq(signals.id, signalId));

  if (!signal) {
    throw new Error(`Signal not found: ${signalId}`);
  }

  const entryPrice = parseFloat(signal.entry_price);
  const tpPriceVal = parseFloat(signal.tp_price);
  const slPriceVal = parseFloat(signal.sl_price);
  // Derive direction from prices (direction is not stored in DB — tp > entry means long)
  const isLong = tpPriceVal > entryPrice;

  // 2. Fetch market_data for signal.pair, timeframe='1h'
  //    WHERE time > signal.closed_at AND time <= signal.closed_at + 8 hours
  const exitTime = signal.closed_at ? new Date(signal.closed_at) : new Date();
  const eightHoursAfter = new Date(exitTime.getTime() + 8 * 60 * 60 * 1000);

  const candles = await workerDb
    .select()
    .from(marketData)
    .where(
      and(
        eq(marketData.pair, signal.pair),
        eq(marketData.timeframe, '1h'),
        gte(marketData.time, exitTime),
        lte(marketData.time, eightHoursAfter)
      )
    )
    .orderBy(asc(marketData.time));

  // If no market data available, mark inconclusive and schedule a retry after 2 hours
  if (candles.length === 0) {
    logger.warn(
      { signalId, pair: signal.pair, exitTime },
      'No market data available for exit validation window — marking inconclusive, will retry'
    );

    await workerDb
      .update(signals)
      .set({
        exit_validated: null,
        exit_validation_reason: 'Market data not yet available for validation window. Retry scheduled.',
      })
      .where(eq(signals.id, signalId));

    // Re-queue with a 2-hour delay for retry
    const connectionOptions: ConnectionOptions = {
      url: config.REDIS_URL,
      maxRetriesPerRequest: null,
    };
    const retryQueue = new Queue('exit-validation', { connection: connectionOptions });
    await retryQueue.add(
      'EXIT_VALIDATION',
      { signalId, exitPrice, tpPrice: tpPriceVal },
      {
        delay: 2 * 60 * 60 * 1000, // 2 hours
        jobId: `exit-validation-retry-${signalId}`,
      }
    );
    await retryQueue.close();
    return;
  }

  // 3 & 4. Walk forward through candles AFTER exit
  const { tpReached, slReached, tpCandleIndex, slCandleIndex, maxRAfterExit } = walkCandles(
    candles,
    entryPrice,
    slPriceVal,
    tpPriceVal,
    isLong
  );

  // 5. time_to_tp_after_exit: minutes between signal.closed_at and first candle that hit TP
  let time_to_tp_after_exit: number | null = null;
  if (tpReached && tpCandleIndex !== null) {
    const tpCandle = candles[tpCandleIndex];
    if (tpCandle) {
      const diffMs = new Date(tpCandle.time).getTime() - exitTime.getTime();
      time_to_tp_after_exit = Math.max(0, Math.round(diffMs / 60000));
    }
  }

  // 6. Determine exit_correct and validation_method
  //    - TP reached AND NOT SL: exit was wrong (price went to TP after exit)
  //    - SL reached AND NOT TP: exit was correct (price reversed, SL would have hit)
  //    - Both reached: check which came first
  //    - Neither: inconclusive
  let exit_correct: boolean | null = null;
  let validation_method: string;
  let exit_validation_reason: string;

  if (tpReached && !slReached) {
    // Price hit TP without hitting SL — exit was premature
    exit_correct = false;
    validation_method = 'price_hit_tp';
    exit_validation_reason = `Price reached TP (${tpPriceVal}) within 8 hours after early exit without hitting SL. Exit was premature.`;
  } else if (slReached && !tpReached) {
    // Price reversed and hit SL — exit was correct
    exit_correct = true;
    validation_method = 'price_reversed';
    exit_validation_reason = `Price reversed and hit SL (${slPriceVal}) within 8 hours after early exit without reaching TP. Exit was correct.`;
  } else if (tpReached && slReached) {
    // Both hit — determine which came first
    const tpFirst = tpCandleIndex !== null && slCandleIndex !== null && tpCandleIndex <= slCandleIndex;
    if (tpFirst) {
      exit_correct = false;
      validation_method = 'price_hit_tp';
      exit_validation_reason = `Price hit TP (${tpPriceVal}) before SL within 8 hours after early exit. Exit was premature.`;
    } else {
      exit_correct = true;
      validation_method = 'price_reversed';
      exit_validation_reason = `Price hit SL (${slPriceVal}) before TP within 8 hours after early exit. Exit was correct.`;
    }
  } else {
    // Neither TP nor SL reached in 8h window
    exit_correct = null;
    validation_method = 'inconclusive';
    exit_validation_reason = 'Neither TP nor SL was reached within 8 hours after early exit. Validation inconclusive.';
  }

  // 7. Update signal: exit_validated, exit_validation_reason
  await workerDb
    .update(signals)
    .set({
      exit_validated: exit_correct,
      exit_validation_reason,
    })
    .where(eq(signals.id, signalId));

  // Calculate R metrics for exit analysis
  const exit_r = signal.actual_rr ? parseFloat(signal.actual_rr.toString()) : 0;
  const tp_r = parseFloat(signal.planned_rr.toString());
  const price_hit_tp_after = tpReached && (slCandleIndex === null || (tpCandleIndex !== null && tpCandleIndex <= slCandleIndex));

  // 8. Upsert signal_exit_analysis with all fields
  const existingAnalysis = await workerDb
    .select()
    .from(signalExitAnalysis)
    .where(eq(signalExitAnalysis.signal_id, signalId));

  if (existingAnalysis.length > 0) {
    // Update existing record
    await workerDb
      .update(signalExitAnalysis)
      .set({
        exit_price: exitPrice.toString(),
        exit_r: exit_r.toString(),
        tp_r: tp_r.toString(),
        max_r_after_exit: maxRAfterExit.toFixed(4),
        price_hit_tp_after,
        time_to_tp_after_exit,
        exit_zone_type: signal.early_exit_zone_type,
        exit_correct,
        validation_method,
      })
      .where(eq(signalExitAnalysis.signal_id, signalId));
  } else {
    // Insert new record
    await workerDb
      .insert(signalExitAnalysis)
      .values({
        signal_id: signalId,
        exit_price: exitPrice.toString(),
        exit_r: exit_r.toString(),
        tp_r: tp_r.toString(),
        max_r_after_exit: maxRAfterExit.toFixed(4),
        price_hit_tp_after,
        time_to_tp_after_exit,
        exit_zone_type: signal.early_exit_zone_type,
        exit_correct,
        validation_method,
      });
  }

  logger.info(
    {
      signalId,
      exitCorrect: exit_correct,
      validationMethod: validation_method,
      maxRAfterExit,
      tpReached,
      slReached,
      timeTpAfterExit: time_to_tp_after_exit,
    },
    'Exit validation V2 completed'
  );

  // 9. If AI enabled: queue ai-analysis job for exit
  const connectionOptions: ConnectionOptions = {
    url: config.REDIS_URL,
    maxRetriesPerRequest: null,
  };
  const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });

  if (config.AI_ENABLED) {
    const aiAnalysisQueue = new Queue('ai-analysis', { connection: connectionOptions });
    try {
      await aiAnalysisQueue.add(
        'ANALYZE_EXIT',
        { signalId, type: 'exit' },
        {
          jobId: `ai-exit-${signalId}`,
        }
      );
      logger.info({ signalId }, 'AI exit analysis job queued after exit validation');
    } catch (aiQueueErr) {
      logger.warn({ signalId, aiQueueErr }, 'Failed to queue AI exit analysis after validation');
    }
    await aiAnalysisQueue.close();
  }

  // 10. Re-queue HEALTH_RECALC
  const healthRecalcQueue = new Queue('health-recalc', { connection: connectionOptions });
  await healthRecalcQueue.add('HEALTH_RECALC', { strategyId: signal.strategy_id });
  await healthRecalcQueue.close();
  await connection.quit();
}
