import { HealthRecalcJobData } from '@quant-os/shared-types';
import { calculateHealthScore, isDegrading } from '@quant-os/shared-utils';
import { Job } from 'bullmq';
import { eq, and, inArray, desc, isNotNull } from 'drizzle-orm';
import Redis from 'ioredis';

import { config } from '../config';
import { signals, strategyHealth, strategies, signalExitAnalysis } from '../db/schema';
import { NotificationService } from '../services/notification.service';
import { logger } from '../utils/logger';

import { workerDb } from './db';

// Create a publisher Redis instance for emitting socket events via Redis Pub/Sub
const pubClient = new Redis(config.REDIS_URL, {
  maxRetriesPerRequest: null,
});

pubClient.on('error', (err) => {
  logger.error({ err }, 'Worker Redis Pub/Sub client error');
});

async function calculateStrategyHealth(strategyId: string, db: typeof workerDb): Promise<{
  total_signals: number;
  win_rate: number;
  profit_factor: number;
  max_drawdown: number;
  avg_planned_rr: number;
  avg_actual_rr: number;
  r_capture_rate: number;
  early_exit_count: number;
  early_exit_accuracy: number;
  skip_count: number;
  skip_accuracy: number;
  expired_count: number;
  expired_tp_hit_rate: number;
  avg_max_favorable_r: number;
  missed_r_per_trade: number;
  backtest_wr: number;
  deviation: number;
  health_score: number;
  is_degrading: boolean;
}> {
  // SECTION 1 — BASIC METRICS (paper + live signals only where outcome IS NOT NULL)
  const nonBacktestSignals = await db
    .select()
    .from(signals)
    .where(
      and(
        eq(signals.strategy_id, strategyId),
        inArray(signals.type, ['paper', 'live']),
        isNotNull(signals.outcome)
      )
    )
    .orderBy(signals.closed_at);

  // win_count, loss_count, breakeven_count
  const win_count = nonBacktestSignals.filter(s => s.outcome === 'win').length;
  const loss_count = nonBacktestSignals.filter(s => s.outcome === 'loss').length;
  const breakeven_count = nonBacktestSignals.filter(s => s.outcome === 'breakeven').length;
  const total_closed = win_count + loss_count + breakeven_count;
  
  // win_rate
  const win_rate = total_closed > 0 ? win_count / total_closed : 0;

  // profit_factor
  let gross_profit = 0;
  let gross_loss = 0;
  for (const s of nonBacktestSignals) {
    if (s.actual_pnl) {
      const pnl = parseFloat(s.actual_pnl.toString());
      if (pnl > 0) {
        gross_profit += pnl;
      } else if (pnl < 0) {
        gross_loss += Math.abs(pnl);
      }
    }
  }
  const profit_factor = gross_loss > 0 ? gross_profit / gross_loss : (gross_profit > 0 ? gross_profit : 1.0);

  // max_drawdown: Build equity curve from signals ordered by closed_at
  let max_drawdown = 0;
  if (nonBacktestSignals.length > 0) {
    let equity = 0;
    let peak = 0;
    for (const s of nonBacktestSignals) {
      if (s.actual_pnl) {
        equity += parseFloat(s.actual_pnl.toString());
        if (equity > peak) {
          peak = equity;
        }
        const drawdown = peak > 0 ? (peak - equity) / peak : 0;
        if (drawdown > max_drawdown) {
          max_drawdown = drawdown;
        }
      }
    }
  }

  // SECTION 2 — R-FACTOR METRICS
  const signalsWithPlannedRR = nonBacktestSignals.filter(s => s.planned_rr !== null);
  const signalsWithActualRR = nonBacktestSignals.filter(s => s.actual_rr !== null);
  
  let sumPlannedRR = 0;
  let sumActualRR = 0;
  for (const s of signalsWithPlannedRR) {
    sumPlannedRR += parseFloat(s.planned_rr!.toString());
  }
  for (const s of signalsWithActualRR) {
    sumActualRR += parseFloat(s.actual_rr!.toString());
  }
  
  const avg_planned_rr = signalsWithPlannedRR.length > 0 ? sumPlannedRR / signalsWithPlannedRR.length : 0;
  const avg_actual_rr = signalsWithActualRR.length > 0 ? sumActualRR / signalsWithActualRR.length : 0;
  const r_capture_rate = avg_planned_rr > 0 ? avg_actual_rr / avg_planned_rr : 0;

  // SECTION 3 — EARLY EXIT METRICS
  const early_exit_signals = nonBacktestSignals.filter(s => s.outcome === 'early_exit');
  const early_exit_count = early_exit_signals.length;
  const early_exit_correct = early_exit_signals.filter(s => s.exit_validated === true).length;
  const early_exit_accuracy = early_exit_count > 0 ? early_exit_correct / early_exit_count : 0;

  // SECTION 4 — SKIP METRICS
  const skip_signals = nonBacktestSignals.filter(
    s => s.status === 'not_taken_missed' || s.status === 'not_taken_skipped'
  );
  const skip_count = skip_signals.length;
  const skip_correct = skip_signals.filter(s => s.skip_validated === true).length;
  const skip_accuracy = skip_count > 0 ? skip_correct / skip_count : 0;

  // SECTION 5 — EXPIRY METRICS
  const expired_signals = nonBacktestSignals.filter(s => s.status === 'expired');
  const expired_count = expired_signals.length;
  
  // Fetch signal_exit_analysis records for expired signals
  let expired_tp_hit_rate = 0;
  if (expired_count > 0) {
    const expiredSignalIds = expired_signals.map(s => s.id);
    const exitAnalyses = await db
      .select()
      .from(signalExitAnalysis)
      .where(inArray(signalExitAnalysis.signal_id, expiredSignalIds));
    
    const tp_hit_count = exitAnalyses.filter(a => a.price_hit_tp_after === true).length;
    expired_tp_hit_rate = expired_count > 0 ? tp_hit_count / expired_count : 0;
  }

  // SECTION 6 — MAX R METRICS
  const signalsWithMaxFavR = nonBacktestSignals.filter(s => s.max_favorable_r !== null);
  const sumMaxFavR = signalsWithMaxFavR.reduce((acc, s) => acc + parseFloat(s.max_favorable_r!.toString()), 0);
  const avg_max_favorable_r = signalsWithMaxFavR.length > 0 ? sumMaxFavR / signalsWithMaxFavR.length : 0;

  // missed_r_per_trade = AVG(planned_rr - actual_rr) WHERE actual_rr IS NOT NULL AND planned_rr IS NOT NULL
  let sumMissedR = 0;
  let missedRCount = 0;
  for (const s of nonBacktestSignals) {
    if (s.planned_rr !== null && s.actual_rr !== null) {
      sumMissedR += (parseFloat(s.planned_rr.toString()) - parseFloat(s.actual_rr.toString()));
      missedRCount++;
    }
  }
  const missed_r_per_trade = missedRCount > 0 ? sumMissedR / missedRCount : 0;

  // SECTION 7 — BACKTEST COMPARISON
  const backtestSignals = await db
    .select()
    .from(signals)
    .where(and(eq(signals.strategy_id, strategyId), eq(signals.type, 'backtest')));
  
  const backtestWin = backtestSignals.filter(s => s.outcome === 'win').length;
  const backtestLoss = backtestSignals.filter(s => s.outcome === 'loss').length;
  const backtestBreakeven = backtestSignals.filter(s => s.outcome === 'breakeven').length;
  const total_closed_bt = backtestWin + backtestLoss + backtestBreakeven;
  const backtest_wr = total_closed_bt > 0 ? backtestWin / total_closed_bt : 0;
  
  const deviation = Math.abs(win_rate - backtest_wr);

  // SECTION 8 — HEALTH SCORE
  // Calculate average AI confidence
  const signalsWithAiConf = nonBacktestSignals.filter(s => s.ai_confidence !== null);
  const avgAiConfidence = signalsWithAiConf.length > 0
    ? signalsWithAiConf.reduce((acc, s) => acc + parseFloat(s.ai_confidence!.toString()), 0) / signalsWithAiConf.length
    : 80.0;

  const health_score = calculateHealthScore({
    win_rate,
    profit_factor,
    max_drawdown,
    deviation,
    ai_score: avgAiConfidence,
  });

  // SECTION 9 — IS DEGRADING
  const is_degrading = isDegrading(health_score, win_rate, backtest_wr);

  return {
    total_signals: nonBacktestSignals.length,
    win_rate,
    profit_factor,
    max_drawdown,
    avg_planned_rr,
    avg_actual_rr,
    r_capture_rate,
    early_exit_count,
    early_exit_accuracy,
    skip_count,
    skip_accuracy,
    expired_count,
    expired_tp_hit_rate,
    avg_max_favorable_r,
    missed_r_per_trade,
    backtest_wr,
    deviation,
    health_score,
    is_degrading,
  };
}

export async function processHealthRecalc(job: Job<HealthRecalcJobData>) {
  const { strategyId } = job.data;
  logger.info({ jobId: job.id, strategyId }, 'Starting V2 health recalculation job');

  try {
    // Fetch previous degrading state before recalculation
    const [previousHealth] = await workerDb
      .select({ is_degrading: strategyHealth.is_degrading })
      .from(strategyHealth)
      .where(eq(strategyHealth.strategy_id, strategyId))
      .orderBy(desc(strategyHealth.calculated_at))
      .limit(1);

    const wasDegradingBefore = previousHealth?.is_degrading ?? false;

    // Calculate all health metrics
    const metrics = await calculateStrategyHealth(strategyId, workerDb);

    // SECTION 9 — UPSERT: Insert new strategy_health record (keep history)
    await workerDb
      .insert(strategyHealth)
      .values({
        strategy_id: strategyId,
        total_signals: metrics.total_signals,
        win_rate: metrics.win_rate.toFixed(4),
        profit_factor: metrics.profit_factor.toFixed(4),
        max_drawdown: metrics.max_drawdown.toFixed(4),
        avg_rr: metrics.avg_actual_rr.toFixed(4),
        backtest_wr: metrics.backtest_wr.toFixed(4),
        live_wr: metrics.win_rate.toFixed(4),
        deviation: metrics.deviation.toFixed(4),
        health_score: metrics.health_score.toFixed(2),
        is_degrading: metrics.is_degrading,
        avg_planned_rr: metrics.avg_planned_rr.toFixed(4),
        avg_actual_rr: metrics.avg_actual_rr.toFixed(4),
        r_capture_rate: metrics.r_capture_rate.toFixed(4),
        early_exit_count: metrics.early_exit_count,
        early_exit_accuracy: metrics.early_exit_accuracy.toFixed(4),
        skip_count: metrics.skip_count,
        skip_accuracy: metrics.skip_accuracy.toFixed(4),
        expired_count: metrics.expired_count,
        expired_tp_hit_rate: metrics.expired_tp_hit_rate.toFixed(4),
        avg_max_favorable_r: metrics.avg_max_favorable_r.toFixed(4),
        missed_r_per_trade: metrics.missed_r_per_trade.toFixed(4),
        calculated_at: new Date(),
      });

    // Only an active strategy can degrade (see VALID_STRATEGY_TRANSITIONS)
    if (metrics.is_degrading) {
      await workerDb
        .update(strategies)
        .set({ status: 'degrading', updated_at: new Date() })
        .where(and(eq(strategies.id, strategyId), eq(strategies.status, 'active')));
    }

    // Send push notification if strategy just transitioned to degrading (was NOT degrading before)
    if (metrics.is_degrading && !wasDegradingBefore) {
      try {
        const [strategy] = await workerDb
          .select({ id: strategies.id, name: strategies.name })
          .from(strategies)
          .where(eq(strategies.id, strategyId))
          .limit(1);

        if (strategy) {
          const notificationService = new NotificationService(pubClient);
          await notificationService.sendStrategyDegradingAlert(strategy, metrics.health_score);
          logger.info({ strategyId, healthScore: metrics.health_score }, 'Strategy degrading push notification sent');
        }
      } catch (notifErr) {
        logger.warn({ notifErr, strategyId }, 'Failed to send strategy degrading push notification — non-critical');
      }
    }

    // SECTION 10 — SOCKET EMIT
    const eventPayload = {
      event: 'strategy:health_updated',
      data: {
        id: strategyId,
        health_score: metrics.health_score,
        is_degrading: metrics.is_degrading,
        r_capture_rate: metrics.r_capture_rate,
        win_rate: metrics.win_rate,
        total_signals: metrics.total_signals,
        profit_factor: metrics.profit_factor,
        max_drawdown: metrics.max_drawdown,
        avg_planned_rr: metrics.avg_planned_rr,
        avg_actual_rr: metrics.avg_actual_rr,
        early_exit_accuracy: metrics.early_exit_accuracy,
        skip_accuracy: metrics.skip_accuracy,
        expired_tp_hit_rate: metrics.expired_tp_hit_rate,
        avg_max_favorable_r: metrics.avg_max_favorable_r,
        missed_r_per_trade: metrics.missed_r_per_trade,
        backtest_wr: metrics.backtest_wr,
        deviation: metrics.deviation,
      },
    };

    // Publish to general socket-events channel
    await pubClient.publish('socket-events', JSON.stringify(eventPayload));
    // Publish to specific topic channel for direct consumers
    await pubClient.publish('strategy:health_updated', JSON.stringify(eventPayload.data));

    logger.info(
      { 
        strategyId, 
        healthScore: metrics.health_score, 
        isDegrading: metrics.is_degrading,
        rCaptureRate: metrics.r_capture_rate,
        winRate: metrics.win_rate,
        totalSignals: metrics.total_signals
      },
      'V2 Health recalculation job completed and socket events emitted'
    );

  } catch (error) {
    logger.error({ error, strategyId }, 'Failed to calculate strategy health');
    throw error;
  }
}

// Cleanup publisher on exit
export async function closeHealthRecalcWorkerRedis() {
  await pubClient.quit();
}
