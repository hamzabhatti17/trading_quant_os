import { SkipValidationJobData } from '@quant-os/shared-types';
import { ConnectionOptions, Job, Queue } from 'bullmq';
import { eq, and, gte, lte, asc } from 'drizzle-orm';
import Redis from 'ioredis';

import { config } from '../config';
import { signals, marketData } from '../db/schema';
import { logger } from '../utils/logger';

import { workerDb } from './db';

export async function processSkipValidation(job: Job<SkipValidationJobData>) {
  const { signalId } = job.data;
  logger.info({ jobId: job.id, signalId }, 'Starting skip validation job (V2)');

  // 1. Fetch signal from DB
  const [signal] = await workerDb
    .select()
    .from(signals)
    .where(eq(signals.id, signalId));

  if (!signal) {
    throw new Error(`Signal not found: ${signalId}`);
  }

  // 2. signal.not_taken_reason determines validation logic
  //    Only validate 'missed' or 'chose_skip' — 'invalid_on_review' is not a trade skip
  const notTakenReason = signal.not_taken_reason;
  if (notTakenReason !== 'missed' && notTakenReason !== 'chose_skip') {
    logger.info(
      { signalId, notTakenReason },
      'Skip validation skipped — not_taken_reason is not missed or chose_skip'
    );
    return;
  }

  const entryPrice = parseFloat(signal.entry_price);
  const tpPriceVal = parseFloat(signal.tp_price);
  const slPriceVal = parseFloat(signal.sl_price);
  // Derive direction from prices (direction is not stored in DB — tp > entry means long)
  const isLong = tpPriceVal > entryPrice;

  // Fetch market_data for pair AFTER signal.triggered_at
  // Walk candles from triggered_at to triggered_at + expiry_minutes
  const triggeredAt = new Date(signal.triggered_at);
  const expiryMs = (signal.expiry_minutes ?? 240) * 60 * 1000;
  const expiryAt = new Date(triggeredAt.getTime() + expiryMs);

  const candles = await workerDb
    .select()
    .from(marketData)
    .where(
      and(
        eq(marketData.pair, signal.pair),
        eq(marketData.timeframe, '1h'),
        gte(marketData.time, triggeredAt),
        lte(marketData.time, expiryAt)
      )
    )
    .orderBy(asc(marketData.time));

  // If no market data available, mark inconclusive and retry after 2 hours
  if (candles.length === 0) {
    logger.warn(
      { signalId, pair: signal.pair, triggeredAt },
      'No market data available for skip validation window — marking inconclusive, will retry'
    );

    // Don't update skip_validated — leave as null (inconclusive)
    // Re-queue with a 2-hour delay for retry
    const connectionOptions: ConnectionOptions = {
      url: config.REDIS_URL,
      maxRetriesPerRequest: null,
    };
    const retryQueue = new Queue('skip-validation', { connection: connectionOptions });
    await retryQueue.add(
      'SKIP_VALIDATION',
      { signalId, tpPrice: tpPriceVal },
      {
        delay: 2 * 60 * 60 * 1000, // 2 hours
        jobId: `skip-validation-retry-${signalId}`,
      }
    );
    await retryQueue.close();
    return;
  }

  // 3. Walk candles chronologically — check if TP or SL is hit first
  let skip_validated: boolean | null = null;
  let tpHitFirst = false;
  let slHitFirst = false;

  for (const candle of candles) {
    const high = parseFloat(candle.high);
    const low = parseFloat(candle.low);

    if (isLong) {
      // For long: TP is above entry, SL is below entry
      if (high >= tpPriceVal) {
        tpHitFirst = true;
        break; // TP hit first — skip was wrong
      }
      if (low <= slPriceVal) {
        slHitFirst = true;
        break; // SL hit first — skip was correct
      }
    } else {
      // For short: TP is below entry, SL is above entry
      if (low <= tpPriceVal) {
        tpHitFirst = true;
        break; // TP hit first — skip was wrong
      }
      if (high >= slPriceVal) {
        slHitFirst = true;
        break; // SL hit first — skip was correct
      }
    }
  }

  // 4. Determine skip_validated
  if (tpHitFirst) {
    // Price hit TP before SL — skip was wrong (valid trade was missed)
    skip_validated = false;
  } else if (slHitFirst) {
    // Price hit SL before TP — skip was correct (would have lost)
    skip_validated = true;
  } else {
    // Neither hit in expiry window — inconclusive
    skip_validated = null;
  }

  // 5. Update signal: skip_validated
  await workerDb
    .update(signals)
    .set({ skip_validated })
    .where(eq(signals.id, signalId));

  logger.info(
    {
      signalId,
      skipValidated: skip_validated,
      tpHitFirst,
      slHitFirst,
      notTakenReason,
    },
    skip_validated !== null
      ? 'Skip validation V2 completed'
      : 'Skip validation V2 inconclusive — neither TP nor SL hit in expiry window'
  );

  // 6. Re-queue HEALTH_RECALC
  const connectionOptions: ConnectionOptions = {
    url: config.REDIS_URL,
    maxRetriesPerRequest: null,
  };
  const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  const healthRecalcQueue = new Queue('health-recalc', { connection: connectionOptions });
  await healthRecalcQueue.add('HEALTH_RECALC', { strategyId: signal.strategy_id });
  await healthRecalcQueue.close();
  await connection.quit();
}
