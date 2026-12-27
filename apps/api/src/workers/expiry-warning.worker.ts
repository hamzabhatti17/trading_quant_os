import { Job } from 'bullmq';
import { and, inArray, sql } from 'drizzle-orm';
import Redis from 'ioredis';

import { config } from '../config';
import { signals } from '../db/schema';
import { NotificationService } from '../services/notification.service';
import { logger } from '../utils/logger';

import { workerDb } from './db';

// Redis key prefix for tracking which signals have already received an expiry warning
const EXPIRY_WARNED_PREFIX = 'expiry_warned:';
// Warn when signal has <= 30 minutes left
const WARN_MINUTES_BEFORE_EXPIRY = 30;

// Shared Redis client for the expiry warning worker
let _redis: Redis | null = null;

function getRedis(): Redis {
  if (!_redis) {
    _redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
    _redis.on('error', (err) => {
      logger.error({ err }, 'ExpiryWarning worker Redis client error');
    });
  }
  return _redis;
}

export async function processExpiryWarning(_job: Job): Promise<void> {
  logger.info('Running expiry-warning check');

  const redis = getRedis();

  // Find signals that are expiring within the next 30 minutes and haven't expired yet.
  // Condition: triggered_at + expiry_minutes - 30 minutes <= NOW() AND triggered_at + expiry_minutes > NOW()
  const expiringSignals = await workerDb
    .select({
      id: signals.id,
      pair: signals.pair,
      session: signals.session,
      planned_rr: signals.planned_rr,
      ai_confidence: signals.ai_confidence,
      triggered_at: signals.triggered_at,
      expiry_minutes: signals.expiry_minutes,
    })
    .from(signals)
    .where(
      and(
        inArray(signals.status, ['generated', 'ai_analyzed', 'pending_review']),
        // triggered_at + expiry_minutes - 30 minutes <= NOW()
        sql`${signals.triggered_at} + (${signals.expiry_minutes} * interval '1 minute') - make_interval(mins => ${WARN_MINUTES_BEFORE_EXPIRY}) <= NOW()`,
        // triggered_at + expiry_minutes > NOW() (not yet expired)
        sql`${signals.triggered_at} + (${signals.expiry_minutes} * interval '1 minute') > NOW()`
      )
    );

  if (expiringSignals.length === 0) {
    logger.debug('No signals expiring in the next 30 minutes');
    return;
  }

  logger.info({ count: expiringSignals.length }, 'Found signals expiring soon');

  const notificationService = new NotificationService(redis);

  for (const signal of expiringSignals) {
    const warnedKey = `${EXPIRY_WARNED_PREFIX}${signal.id}`;

    // Only send once per signal
    const alreadyWarned = await redis.exists(warnedKey);
    if (alreadyWarned) {
      continue;
    }

    // Calculate minutes left
    const expiresAt = new Date(signal.triggered_at.getTime() + signal.expiry_minutes * 60_000);
    const minutesLeft = Math.max(0, Math.round((expiresAt.getTime() - Date.now()) / 60_000));

    try {
      await notificationService.sendExpiryWarning(
        {
          id: signal.id,
          pair: signal.pair,
          session: signal.session,
          planned_rr: signal.planned_rr,
          ai_confidence: signal.ai_confidence,
        },
        minutesLeft
      );

      // Mark as warned — TTL slightly longer than expiry window to avoid re-sending
      const ttlSeconds = signal.expiry_minutes * 60 + 300; // expiry + 5 min buffer
      await redis.set(warnedKey, '1', 'EX', ttlSeconds);

      logger.info({ signalId: signal.id, pair: signal.pair, minutesLeft }, 'Expiry warning push notification sent');
    } catch (err) {
      logger.warn({ err, signalId: signal.id }, 'Failed to send expiry warning — will retry next cycle');
    }
  }
}

export async function closeExpiryWarningWorkerRedis(): Promise<void> {
  if (_redis) {
    await _redis.quit();
    _redis = null;
  }
}
