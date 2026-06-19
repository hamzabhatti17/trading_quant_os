import { eq } from 'drizzle-orm';
import Redis from 'ioredis';

import { db } from '../db/client';
import { pushDevices } from '../db/schema';
import { logger } from '../utils/logger';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface PushNotification {
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

/** Minimal shape of a signal needed for notification helpers */
export interface SignalForNotification {
  id: string;
  pair: string;
  session: string;
  planned_rr: number | string;
  ai_confidence?: number | string | null;
}

/** Minimal shape of a strategy needed for notification helpers */
export interface StrategyForNotification {
  id: string;
  name: string;
}

// ─── Expo push endpoint ───────────────────────────────────────────────────────

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_BATCH_SIZE = 100;

// ─── Rate limiting constants ──────────────────────────────────────────────────

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_SECONDS = 3600; // 1 hour

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatRR(rr: number | string): string {
  const n = typeof rr === 'string' ? parseFloat(rr) : rr;
  return isNaN(n) ? String(rr) : `${n.toFixed(1)}R`;
}

// ─── Service ─────────────────────────────────────────────────────────────────

export class NotificationService {
  private readonly redis: Redis;
  private readonly dbClient: typeof db;

  constructor(redisClient: Redis, dbClient: typeof db = db) {
    this.redis = redisClient;
    this.dbClient = dbClient;
  }

  // ── Rate limiting ───────────────────────────────────────────────────────────

  /**
   * Returns the current push count for this hour.
   * Increments the counter and sets TTL on first call.
   */
  private async incrementPushCount(): Promise<number> {
    const hourKey = `push_count:${new Date().getUTCHours()}:${Math.floor(Date.now() / (RATE_LIMIT_WINDOW_SECONDS * 1000))}`;
    const count = await this.redis.incr(hourKey);
    if (count === 1) {
      // First notification this window — set TTL
      await this.redis.expire(hourKey, RATE_LIMIT_WINDOW_SECONDS);
    }
    return count;
  }

  private async getCurrentPushCount(): Promise<number> {
    const hourKey = `push_count:${new Date().getUTCHours()}:${Math.floor(Date.now() / (RATE_LIMIT_WINDOW_SECONDS * 1000))}`;
    const val = await this.redis.get(hourKey);
    return val ? parseInt(val, 10) : 0;
  }

  // ── Core send ───────────────────────────────────────────────────────────────

  /**
   * Send a push notification to all active devices.
   * Respects rate limit: if > 5 per hour, batches into a digest.
   * Never throws — errors are logged and swallowed so callers are never blocked.
   */
  async sendToAll(notification: PushNotification): Promise<void> {
    try {
      const currentCount = await this.getCurrentPushCount();

      if (currentCount >= RATE_LIMIT_MAX) {
        // Rate limit exceeded — send a digest instead
        logger.warn(
          { currentCount, limit: RATE_LIMIT_MAX },
          'Push rate limit reached — sending digest notification'
        );
        await this._sendDigest(notification);
        return;
      }

      await this.incrementPushCount();
      await this._dispatchToAll(notification);
    } catch (err) {
      logger.error({ err }, 'NotificationService.sendToAll failed — swallowing error to avoid blocking caller');
    }
  }

  /**
   * Dispatch a notification to all active device tokens in batches of 100.
   */
  private async _dispatchToAll(notification: PushNotification): Promise<void> {
    const devices = await this.dbClient
      .select({ push_token: pushDevices.push_token })
      .from(pushDevices)
      .where(eq(pushDevices.is_active, true));

    if (devices.length === 0) {
      logger.debug('No active push devices — skipping notification dispatch');
      return;
    }

    const tokens = devices.map((d) => d.push_token);

    // Batch into groups of EXPO_BATCH_SIZE
    for (let i = 0; i < tokens.length; i += EXPO_BATCH_SIZE) {
      const batch = tokens.slice(i, i + EXPO_BATCH_SIZE);
      await this._sendBatch(batch, notification);
    }
  }

  /**
   * Send a single batch of tokens to the Expo push API.
   * Handles DeviceNotRegistered errors by deactivating those tokens.
   */
  private async _sendBatch(tokens: string[], notification: PushNotification): Promise<void> {
    const messages = tokens.map((token) => ({
      to: token,
      title: notification.title,
      body: notification.body,
      data: notification.data ?? {},
      sound: 'default' as const,
      badge: 1,
    }));

    let response: Response;
    try {
      response = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(messages),
      });
    } catch (fetchErr) {
      logger.error({ fetchErr }, 'Failed to reach Expo push API');
      return;
    }

    if (!response.ok) {
      logger.error({ status: response.status }, 'Expo push API returned non-OK status');
      return;
    }

    let json: { data?: Array<{ status: string; message?: string; details?: { error?: string } }> };
    try {
      json = await response.json() as typeof json;
    } catch {
      logger.warn('Failed to parse Expo push API response');
      return;
    }

    // Check each ticket for DeviceNotRegistered errors
    const receipts = json.data ?? [];
    const deactivateTokens: string[] = [];

    for (let i = 0; i < receipts.length; i++) {
      const receipt = receipts[i];
      if (receipt?.status === 'error' && receipt.details?.error === 'DeviceNotRegistered') {
        const token = tokens[i];
        if (token) {
          deactivateTokens.push(token);
        }
      }
    }

    if (deactivateTokens.length > 0) {
      logger.info({ count: deactivateTokens.length }, 'Deactivating unregistered push tokens');
      for (const token of deactivateTokens) {
        await this.dbClient
          .update(pushDevices)
          .set({ is_active: false })
          .where(eq(pushDevices.push_token, token));
      }
    }

    logger.info(
      { sent: tokens.length, deactivated: deactivateTokens.length },
      'Push notification batch sent'
    );
  }

  /**
   * Send a digest notification when rate limit is exceeded.
   * Bypasses the rate limit counter — this is the fallback.
   */
  private async _sendDigest(notification: PushNotification): Promise<void> {
    const digestNotification: PushNotification = {
      title: '📊 quant-os Updates',
      body: `You have new activity: ${notification.title}`,
      data: notification.data,
    };
    await this._dispatchToAll(digestNotification);
  }

  // ── Domain-specific helpers ─────────────────────────────────────────────────

  async sendSignalAlert(signal: SignalForNotification): Promise<void> {
    const confidence = signal.ai_confidence != null
      ? Math.round(typeof signal.ai_confidence === 'string' ? parseFloat(signal.ai_confidence) : signal.ai_confidence)
      : null;

    await this.sendToAll({
      title: `🎯 ${signal.pair} — ${formatRR(signal.planned_rr)}`,
      body: `${signal.session} session${confidence != null ? ` • ${confidence}% AI confidence` : ''}`,
      data: { type: 'signal', signalId: signal.id },
    });
  }

  async sendStrategyDegradingAlert(
    strategy: StrategyForNotification,
    healthScore: number
  ): Promise<void> {
    await this.sendToAll({
      title: `⚠️ ${strategy.name} Degrading`,
      body: `Health score dropped to ${Math.round(healthScore)}. Review recommended.`,
      data: { type: 'strategy', strategyId: strategy.id },
    });
  }

  async sendExpiryWarning(signal: SignalForNotification, minutesLeft: number): Promise<void> {
    await this.sendToAll({
      title: `⏰ Signal Expiring: ${signal.pair}`,
      body: `${minutesLeft} minutes left — ${formatRR(signal.planned_rr)} setup`,
      data: { type: 'signal', signalId: signal.id },
    });
  }
}
