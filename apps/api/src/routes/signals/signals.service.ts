import {
  AssetClass,
  EarlyExitReason,
  NotTakenReason,
  PaginatedResponse,
  RiskDecision,
  Session,
  Signal,
  SignalExitAnalysis,
  SignalOutcome,
  SignalStatus,
  SignalType,
  ServerToClientEvents,
} from '@quant-os/shared-types';
import {
  calculateActualRR,
  calculatePlannedRR,
  canTransitionTo,
  getMarketSession,
  MIN_RR_TO_GENERATE,
} from '@quant-os/shared-utils';
import { sql, eq, and, or, gte, lte, desc, asc, isNull, gt, inArray } from 'drizzle-orm';
import { createHash } from 'crypto';
import Redis from 'ioredis';
import { Server } from 'socket.io';

import { config } from '../../config';
import { db } from '../../db/client';
import { assetClassEnum, marketData, signalExitAnalysis, signals, signalStatusEnum, signalTypeEnum, strategies } from '../../db/schema';
import { audit } from '../../services/audit.service';
import { executor } from '../../services/exchange/executor';
import { NotificationService } from '../../services/notification.service';
import { lockGate, RiskService } from '../../services/risk/risk.service';
import { Candidate } from '../../services/risk/risk-math';
import { telegram } from '../../services/telegram.service';
import { logger } from '../../utils/logger';
import { AppError, ErrorCode } from '../../utils/typed-errors';
import { signalsCreatedCounter } from '../../utils/metrics';
import { newsService } from '../../services/news/news.service';

import {
  CreateSignalBodyType,
  EarlyExitBodyType,
  ManualValidateBodyType,
  NotTakenBodyType,
  RecordOutcomeBodyType,
  SignalsQueryParamsType,
  UpdateSignalStatusBodyType,
} from './signals.schema';

type SignalStatusDb = (typeof signalStatusEnum.enumValues)[number];
type SignalTypeDb = (typeof signalTypeEnum.enumValues)[number];
type AssetClassDb = (typeof assetClassEnum.enumValues)[number];

export const STATUS_MAP_TO_DB: Record<SignalStatus, SignalStatusDb> = {
  [SignalStatus.Generated]: 'generated',
  [SignalStatus.AIAnalyzed]: 'ai_analyzed',
  [SignalStatus.PendingReview]: 'pending_review',
  [SignalStatus.Approved]: 'approved',
  [SignalStatus.Rejected]: 'rejected',
  [SignalStatus.NotTakenMissed]: 'not_taken_missed',
  [SignalStatus.NotTakenSkipped]: 'not_taken_skipped',
  [SignalStatus.Executed]: 'executed',
  [SignalStatus.ClosedWin]: 'closed_win',
  [SignalStatus.ClosedLoss]: 'closed_loss',
  [SignalStatus.ClosedEarlyExit]: 'closed_early_exit',
  [SignalStatus.ClosedBreakeven]: 'closed_breakeven',
  [SignalStatus.Expired]: 'expired',
};

export const STATUS_MAP_FROM_DB: Record<string, SignalStatus> = {
  generated: SignalStatus.Generated,
  ai_analyzed: SignalStatus.AIAnalyzed,
  pending_review: SignalStatus.PendingReview,
  approved: SignalStatus.Approved,
  rejected: SignalStatus.Rejected,
  not_taken_missed: SignalStatus.NotTakenMissed,
  not_taken_skipped: SignalStatus.NotTakenSkipped,
  executed: SignalStatus.Executed,
  closed_win: SignalStatus.ClosedWin,
  closed_loss: SignalStatus.ClosedLoss,
  closed_early_exit: SignalStatus.ClosedEarlyExit,
  closed_breakeven: SignalStatus.ClosedBreakeven,
  expired: SignalStatus.Expired,
};

export function mapSignalFromDb(dbRow: typeof signals.$inferSelect): Signal {
  const entry = parseFloat(dbRow.entry_price);
  const tp = parseFloat(dbRow.tp_price);
  const direction: 'long' | 'short' = tp > entry ? 'long' : 'short';

  return {
    id: dbRow.id,
    strategy_id: dbRow.strategy_id,
    strategy_version: dbRow.strategy_version,
    asset_class: dbRow.asset_class as AssetClass,
    pair: dbRow.pair,
    type: dbRow.type as SignalType,
    status: STATUS_MAP_FROM_DB[dbRow.status] || SignalStatus.Generated,
    direction,
    entry_price: entry,
    sl_price: parseFloat(dbRow.sl_price),
    tp_price: tp,
    planned_rr: parseFloat(dbRow.planned_rr),
    actual_rr: dbRow.actual_rr ? parseFloat(dbRow.actual_rr) : null,
    early_exit_price: dbRow.early_exit_price ? parseFloat(dbRow.early_exit_price) : null,
    early_exit_reason: dbRow.early_exit_reason as EarlyExitReason,
    early_exit_zone_type: dbRow.early_exit_zone_type,
    max_favorable_r: dbRow.max_favorable_r ? parseFloat(dbRow.max_favorable_r) : null,
    max_adverse_r: dbRow.max_adverse_r ? parseFloat(dbRow.max_adverse_r) : null,
    exit_validated: dbRow.exit_validated,
    exit_validation_reason: dbRow.exit_validation_reason,
    not_taken_reason: dbRow.not_taken_reason as NotTakenReason | null,
    skip_validated: dbRow.skip_validated,
    expiry_minutes: dbRow.expiry_minutes,
    expired_at: dbRow.expired_at instanceof Date ? dbRow.expired_at.toISOString() : dbRow.expired_at,
    session: dbRow.session,
    asset_class_spread: dbRow.asset_class_spread ? parseFloat(dbRow.asset_class_spread) : null,
    market_regime: dbRow.market_regime,
    htf_bias: dbRow.htf_bias,
    news_impact_level: dbRow.news_impact_level,
    ai_confidence: dbRow.ai_confidence ? parseFloat(dbRow.ai_confidence) : null,
    ai_market_summary: dbRow.ai_market_summary,
    ai_exit_analysis: dbRow.ai_exit_analysis,
    human_notes: dbRow.human_notes,
    outcome: dbRow.outcome as SignalOutcome,
    actual_pnl: dbRow.actual_pnl ? parseFloat(dbRow.actual_pnl) : null,
    triggered_at: dbRow.triggered_at instanceof Date ? dbRow.triggered_at.toISOString() : dbRow.triggered_at,
    executed_at: dbRow.executed_at ? (dbRow.executed_at instanceof Date ? dbRow.executed_at.toISOString() : dbRow.executed_at) : null,
    closed_at: dbRow.closed_at ? (dbRow.closed_at instanceof Date ? dbRow.closed_at.toISOString() : dbRow.closed_at) : null,
  };
}

export function mapSignalExitAnalysisFromDb(dbRow: typeof signalExitAnalysis.$inferSelect): SignalExitAnalysis {
  return {
    id: dbRow.id,
    signal_id: dbRow.signal_id,
    exit_price: parseFloat(dbRow.exit_price),
    exit_r: parseFloat(dbRow.exit_r),
    tp_r: parseFloat(dbRow.tp_r),
    max_r_after_exit: dbRow.max_r_after_exit ? parseFloat(dbRow.max_r_after_exit) : 0,
    price_hit_tp_after: dbRow.price_hit_tp_after ?? false,
    time_to_tp_after_exit: dbRow.time_to_tp_after_exit,
    exit_zone_type: dbRow.exit_zone_type ?? '',
    exit_correct: dbRow.exit_correct ?? false,
    validation_method: dbRow.validation_method ?? '',
    ai_analysis: dbRow.ai_analysis,
    created_at: dbRow.created_at instanceof Date ? dbRow.created_at.toISOString() : dbRow.created_at,
  };
}

/** Queue interface for BullMQ queues used by the signals service */
interface SignalQueues {
  backtest: { add: (name: string, data: Record<string, unknown>) => Promise<unknown> };
  healthRecalc: { add: (name: string, data: Record<string, unknown>) => Promise<unknown> };
  exitValidation: { add: (name: string, data: Record<string, unknown>) => Promise<unknown> };
  skipValidation: { add: (name: string, data: Record<string, unknown>) => Promise<unknown> };
  signalExpiry: { add: (name: string, data: Record<string, unknown>) => Promise<unknown> };
  aiAnalysis: { add: (name: string, data: Record<string, unknown>, opts?: Record<string, unknown>) => Promise<unknown> };
}

export class SignalsService {
  constructor(
    private readonly dbClient: typeof db,
    private readonly io?: Server<Record<string, never>, ServerToClientEvents>,
    private readonly queues?: Partial<SignalQueues> | null,
    private readonly redis?: Redis | null,
    /** Who is asking, for the audit log. */
    private readonly actor: string = 'system'
  ) {}

  /** Log a refused trade, then refuse it. */
  private async refuse(
    what: string, decision: RiskDecision, pair: string, strategy_id: string, signal_id: string | null = null
  ): Promise<never> {
    const failed = decision.checks.filter((c) => !c.passed);
    const why = failed.map((c) => `${c.label}: ${c.value}, needs ${c.limit}`).join('; ');
    const message = `Blocked ${what}. ${why}`;
    await audit({ kind: 'decision', actor: 'risk engine', message, pair, strategy_id, signal_id, detail: { ...decision } });
    telegram.alert(`🚫 ${message}`);
    throw new AppError(ErrorCode.RISK_BLOCKED, message, 409, { failed: failed.map((c) => c.key) });
  }

  /** Log a finished trade and apply the loss limits. The result is saved already, so nothing here may fail it. */
  private async afterClose(signal: Signal): Promise<void> {
    try {
      const r = signal.actual_rr ?? 0;
      const message = `Closed ${signal.type} ${signal.pair} ${signal.direction}: ${r >= 0 ? '+' : ''}${r.toFixed(2)}R (${signal.status})`;
      await audit({ kind: 'signal', actor: this.actor, message, pair: signal.pair, strategy_id: signal.strategy_id, signal_id: signal.id });
      if (signal.type === SignalType.backtest) return;
      telegram.alert(`${r > 0 ? '🟢' : '🔴'} ${message}`);
      await new RiskService().enforce();
    } catch (err) {
      logger.error({ err, signalId: signal.id }, 'Risk checks after a closed trade failed');
    }
  }

  private hashObject(obj: any): string {
    const sortedStr = JSON.stringify(obj, Object.keys(obj).sort());
    return createHash('sha256').update(sortedStr).digest('hex');
  }

  private async invalidateCache(): Promise<void> {
    if (this.redis) {
      try {
        const listKeys = await this.redis.keys('signals:list:*');
        if (listKeys.length > 0) {
          await this.redis.del(...listKeys);
        }
        const statsKeys = await this.redis.keys('signals:stats:*');
        if (statsKeys.length > 0) {
          await this.redis.del(...statsKeys);
        }
      } catch (err) {
        // Suppress/log caching errors so they don't break write operations
        // eslint-disable-next-line no-console
        console.warn('[SignalsService] Cache invalidation failed:', err);
      }
    }
  }

  async findAll(filters: SignalsQueryParamsType): Promise<PaginatedResponse<Signal>> {
    // Enforce limits (Optimization 3)
    const finalLimit = Math.min(100, filters.limit || 20);
    const normalizedFilters = { ...filters, limit: finalLimit };

    const cacheKey = `signals:list:${this.hashObject(normalizedFilters)}`;
    if (this.redis) {
      try {
        const cached = await this.redis.get(cacheKey);
        if (cached) {
          return JSON.parse(cached);
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[SignalsService] Cache read failed in findAll:', err);
      }
    }

    const { status, outcome, pair, strategy_id, type, date_from, date_to, page, lastId, sort } = normalizedFilters;
    const conditions = [];

    if (status) {
      conditions.push(eq(signals.status, STATUS_MAP_TO_DB[status]));
    }
    if (outcome) {
      conditions.push(eq(signals.outcome, outcome));
    }
    if (pair) {
      conditions.push(eq(signals.pair, pair));
    }
    if (strategy_id) {
      conditions.push(eq(signals.strategy_id, strategy_id));
    }
    if (type) {
      conditions.push(eq(signals.type, type));
    }
    if (date_from) {
      conditions.push(gte(signals.triggered_at, new Date(date_from)));
    }
    if (date_to) {
      conditions.push(lte(signals.triggered_at, new Date(date_to)));
    }

    // Cursor-based pagination (Optimization 3)
    if (lastId) {
      conditions.push(gt(signals.id, lastId));
    }

    const countResult = await this.dbClient
      .select({ count: sql<number>`count(*)` })
      .from(signals)
      .where(conditions.length > 0 ? and(...conditions) : undefined);

    const total = Number(countResult[0]?.count ?? 0);

    let orderByClause = desc(signals.triggered_at);
    if (sort) {
      const parts = sort.split(':');
      const field = parts[0] as keyof typeof signals;
      const direction = parts[1];
      if (field && field in signals) {
        const sortField = (signals as unknown as Record<string, unknown>)[field as string];
        if (sortField) {
          orderByClause = direction === 'asc' ? asc(sortField as Parameters<typeof asc>[0]) : desc(sortField as Parameters<typeof desc>[0]);
        }
      }
    }

    const query = this.dbClient
      .select()
      .from(signals)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .limit(finalLimit);

    // Skip offset if cursor-based pagination is used
    if (!lastId) {
      query.offset((page - 1) * finalLimit);
    }

    const rows = await query.orderBy(orderByClause);
    const items = rows.map(mapSignalFromDb);

    const result = {
      items,
      total,
      page,
      limit: finalLimit,
    };

    if (this.redis) {
      try {
        await this.redis.setex(cacheKey, 30, JSON.stringify(result));
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[SignalsService] Cache write failed in findAll:', err);
      }
    }

    return result;
  }

  async findById(id: string): Promise<Signal & { exitAnalysis?: SignalExitAnalysis }> {
    const rows = await this.dbClient
      .select({
        signal: signals,
        exitAnalysis: signalExitAnalysis,
      })
      .from(signals)
      .leftJoin(signalExitAnalysis, eq(signals.id, signalExitAnalysis.signal_id))
      .where(eq(signals.id, id));

    if (rows.length === 0) {
      throw AppError.notFound('Signal', id);
    }

    const firstRow = rows[0];
    if (!firstRow) {
      throw AppError.notFound('Signal', id);
    }

    const { signal, exitAnalysis } = firstRow;
    const mappedSignal = mapSignalFromDb(signal);

    return {
      ...mappedSignal,
      exitAnalysis: exitAnalysis ? mapSignalExitAnalysisFromDb(exitAnalysis) : undefined,
    };
  }

  async create(input: CreateSignalBodyType): Promise<Signal> {
    const [strategy] = await this.dbClient
      .select()
      .from(strategies)
      .where(and(eq(strategies.id, input.strategy_id), isNull(strategies.deleted_at)));

    if (!strategy) {
      throw AppError.notFound('Strategy', input.strategy_id);
    }

    const planned_rr = calculatePlannedRR(
      input.entry_price,
      input.sl_price,
      input.tp_price,
      input.direction
    );

    if (planned_rr < MIN_RR_TO_GENERATE) {
      throw AppError.rrBelowMinimum(planned_rr, MIN_RR_TO_GENERATE);
    }

    const session = input.session || getMarketSession(input.triggered_at ? new Date(input.triggered_at) : new Date());

    // News around the signal, unless the caller already rated it.
    let newsLevel: string | null = input.news_impact_level ?? null;
    if (!newsLevel) {
      try {
        const news = await newsService.assess(
          input.pair,
          input.triggered_at ? new Date(input.triggered_at) : new Date()
        );
        newsLevel = news.level;
      } catch {
        newsLevel = null; // feeds down: leave it unrated rather than block the signal
      }
    }

    const newRow: typeof signals.$inferInsert = {
      strategy_id: input.strategy_id,
      strategy_version: strategy.version,
      asset_class: input.asset_class as AssetClassDb,
      pair: input.pair,
      type: input.type as SignalTypeDb,
      status: input.status ? STATUS_MAP_TO_DB[input.status] : 'generated',
      entry_price: input.entry_price.toString(),
      sl_price: input.sl_price.toString(),
      tp_price: input.tp_price.toString(),
      planned_rr: planned_rr.toString(),
      actual_rr: input.actual_rr?.toString() ?? null,
      outcome: input.outcome ?? null,
      actual_pnl: input.actual_pnl?.toString() ?? null,
      max_favorable_r: input.max_favorable_r?.toString() ?? null,
      max_adverse_r: input.max_adverse_r?.toString() ?? null,
      expiry_minutes: strategy.signal_expiry_minutes,
      session,
      asset_class_spread: input.asset_class_spread?.toString() ?? null,
      market_regime: input.market_regime ?? null,
      htf_bias: input.htf_bias ?? null,
      news_impact_level: newsLevel,
      ai_confidence: input.ai_confidence?.toString() ?? null,
      ai_market_summary: input.ai_market_summary ?? null,
      ai_exit_analysis: input.ai_exit_analysis ?? null,
      human_notes: input.human_notes ?? null,
      triggered_at: input.triggered_at ? new Date(input.triggered_at) : new Date(),
      executed_at: input.executed_at ? new Date(input.executed_at) : null,
      closed_at: input.closed_at ? new Date(input.closed_at) : null,
    };

    // A new paper trade or live signal must pass the risk limits. Finished trades
    // entered by hand and backtest trades open no position.
    const book = input.type === SignalType.backtest || input.outcome || input.closed_at ? null : input.type;
    const candidate: Candidate = input;
    const { inserted, decision } = await this.dbClient.transaction(async (tx) => {
      let decision: RiskDecision | null = null;
      if (book) {
        await lockGate(tx);
        const risk = new RiskService(tx);
        decision = await risk.evaluate(book, input.strategy_id, candidate);
        if (!decision.allowed) return { inserted: null, decision };
        newRow.risk_pct = String(await risk.riskPerTrade());
      }
      const [row] = await tx.insert(signals).values(newRow).returning();
      return { inserted: row ?? null, decision };
    });
    const what = `${input.type} ${input.pair} ${input.direction} from ${strategy.name}`;
    if (decision && !decision.allowed) return this.refuse(what, decision, input.pair, input.strategy_id);
    if (!inserted) {
      throw new Error('Failed to insert signal');
    }

    const mapped = mapSignalFromDb(inserted);

    if (book) {
      const message = `New ${what}: entry ${input.entry_price}, stop ${input.sl_price}, target ${input.tp_price}`;
      await audit({
        kind: 'signal', actor: this.actor, message, pair: input.pair, strategy_id: input.strategy_id,
        signal_id: mapped.id, detail: { ...decision },
      });
      telegram.alert(`🎯 ${message}`);
      if (book === 'paper') executor.wake();
    }

    // Track created signal metric
    signalsCreatedCounter.labels(mapped.pair, mapped.asset_class).inc();

    if (this.io) {
      this.io.emit('signal:new', mapped);
    }

    // Queue AI analysis job immediately after signal creation (non-blocking)
    if (config.AI_ENABLED && this.queues?.aiAnalysis) {
      try {
        await this.queues.aiAnalysis.add(
          'ANALYZE_SIGNAL',
          { signalId: mapped.id, type: 'signal' },
          { delay: 0, jobId: `ai-analyze-${mapped.id}` }
        );
        // Log is handled by the logger utility — use console as fallback since logger may not be in scope
        // The worker will update status to PendingReview once analysis completes
      } catch (queueErr) {
        // Queue failure must never block signal creation
        // eslint-disable-next-line no-console
        console.warn(`[SignalsService] Failed to queue AI analysis for signal ${mapped.id}:`, queueErr);
      }
    }

    // Send push notification to all registered devices (async, never blocks)
    if (this.redis) {
      const notificationService = new NotificationService(this.redis, this.dbClient);
      void notificationService.sendSignalAlert({
        id: mapped.id,
        pair: mapped.pair,
        session: mapped.session,
        planned_rr: mapped.planned_rr,
        ai_confidence: mapped.ai_confidence,
      });
    }

    await this.invalidateCache();
    return mapped;
  }

  async updateStatus(id: string, body: UpdateSignalStatusBodyType): Promise<Signal> {
    const [current] = await this.dbClient
      .select()
      .from(signals)
      .where(eq(signals.id, id));

    if (!current) {
      throw AppError.notFound('Signal', id);
    }

    const currentStatus = STATUS_MAP_FROM_DB[current.status] || SignalStatus.Generated;
    const nextStatus = body.status;

    // Allow same-status updates when only notes are being modified (notes auto-save flow).
    // Otherwise enforce strict state machine transitions.
    if (nextStatus !== currentStatus && !canTransitionTo(currentStatus, nextStatus)) {
      throw AppError.invalidTransition(currentStatus, nextStatus);
    }

    // Minutes or hours may have passed since the signal, so approving checks everything again.
    if (nextStatus === SignalStatus.Approved && currentStatus !== nextStatus && current.type !== 'backtest') {
      const signal = mapSignalFromDb(current);
      const decision = await new RiskService().evaluate(current.type, current.strategy_id, signal, id);
      if (!decision.allowed) {
        return this.refuse(`approval of ${signal.type} ${signal.pair} ${signal.direction}`, decision, signal.pair, signal.strategy_id, id);
      }
    }

    const updateData: Partial<typeof signals.$inferInsert> = {
      status: STATUS_MAP_TO_DB[nextStatus] as typeof signals.$inferInsert['status'],
    };

    if (body.human_notes !== undefined) {
      updateData.human_notes = body.human_notes;
    }

    if (nextStatus === SignalStatus.Executed) {
      updateData.executed_at = new Date();
    } else if (nextStatus === SignalStatus.Expired) {
      updateData.expired_at = new Date();
      updateData.outcome = 'expired';
      updateData.closed_at = new Date();
    }

    const updatedRows = await this.dbClient
      .update(signals)
      .set(updateData)
      .where(eq(signals.id, id))
      .returning();

    const updated = updatedRows[0];
    if (!updated) {
      throw new Error('Failed to update signal status');
    }

    const mapped = mapSignalFromDb(updated);

    if (this.io) {
      this.io.emit('signal:updated', {
        id: mapped.id,
        status: mapped.status,
        human_notes: mapped.human_notes,
      });
    }

    if (nextStatus !== currentStatus) {
      await audit({
        kind: 'signal', actor: this.actor, message: `${mapped.type} ${mapped.pair}: ${currentStatus} → ${nextStatus}`,
        pair: mapped.pair, strategy_id: mapped.strategy_id, signal_id: id,
      });
    }

    await this.invalidateCache();
    return mapped;
  }

  async recordOutcome(id: string, body: RecordOutcomeBodyType): Promise<Signal> {
    const [current] = await this.dbClient
      .select()
      .from(signals)
      .where(eq(signals.id, id));

    if (!current) {
      throw AppError.notFound('Signal', id);
    }

    const currentStatus = STATUS_MAP_FROM_DB[current.status] || SignalStatus.Generated;
    if (currentStatus !== SignalStatus.Executed) {
      throw new AppError(
        ErrorCode.CONFLICT,
        `Outcome can only be recorded on Executed signals. Current status: ${currentStatus}`,
        409
      );
    }

    let nextStatus: SignalStatus;
    if (body.outcome === SignalOutcome.win) {
      nextStatus = SignalStatus.ClosedWin;
    } else if (body.outcome === SignalOutcome.loss) {
      nextStatus = SignalStatus.ClosedLoss;
    } else if (body.outcome === SignalOutcome.breakeven) {
      nextStatus = SignalStatus.ClosedBreakeven;
    } else {
      nextStatus = SignalStatus.ClosedWin; // fallback
    }

    let actual_rr: number | null = body.actual_rr ?? null;
    if (actual_rr === null && body.close_price !== undefined && body.close_price !== null) {
      const entry = parseFloat(current.entry_price);
      const tp = parseFloat(current.tp_price);
      const direction = tp > entry ? 'long' : 'short';

      actual_rr = calculateActualRR(
        entry,
        parseFloat(current.sl_price),
        body.close_price,
        direction
      );
    }

    const updateData: Partial<typeof signals.$inferInsert> = {
      status: STATUS_MAP_TO_DB[nextStatus] as typeof signals.$inferInsert['status'],
      outcome: body.outcome as typeof signals.$inferInsert['outcome'],
      closed_at: new Date(),
    };

    if (body.actual_pnl !== undefined && body.actual_pnl !== null) {
      updateData.actual_pnl = body.actual_pnl.toString();
    }
    if (body.human_notes !== undefined && body.human_notes !== null) {
      updateData.human_notes = body.human_notes;
    }
    if (actual_rr !== null) {
      updateData.actual_rr = actual_rr.toString();
    }

    const updatedRows = await this.dbClient
      .update(signals)
      .set(updateData)
      .where(eq(signals.id, id))
      .returning();

    const updated = updatedRows[0];
    if (!updated) {
      throw new Error('Failed to update signal outcome');
    }

    const mapped = mapSignalFromDb(updated);

    if (this.io) {
      this.io.emit('signal:updated', {
        id: mapped.id,
        status: mapped.status,
        outcome: mapped.outcome,
        actual_pnl: mapped.actual_pnl,
        closed_at: mapped.closed_at,
        actual_rr: mapped.actual_rr,
      });
    }

    if (this.queues?.healthRecalc) {
      await this.queues.healthRecalc.add('HEALTH_RECALC', { strategyId: mapped.strategy_id });
    }

    await this.afterClose(mapped);
    await this.invalidateCache();
    return mapped;
  }

  async recordEarlyExit(id: string, body: EarlyExitBodyType): Promise<Signal> {
    const [current] = await this.dbClient
      .select()
      .from(signals)
      .where(eq(signals.id, id));

    if (!current) {
      throw AppError.notFound('Signal', id);
    }

    const currentStatus = STATUS_MAP_FROM_DB[current.status] || SignalStatus.Generated;
    if (currentStatus !== SignalStatus.Executed) {
      throw new AppError(
        ErrorCode.CONFLICT,
        `Early exit can only be recorded on Executed signals. Current status: ${currentStatus}`,
        409
      );
    }

    const entry = parseFloat(current.entry_price);
    const tp = parseFloat(current.tp_price);
    const direction = tp > entry ? 'long' : 'short';

    const actual_rr = calculateActualRR(
      entry,
      parseFloat(current.sl_price),
      body.exit_price,
      direction
    );

    const updatedRows = await this.dbClient
      .update(signals)
      .set({
        status: 'closed_early_exit',
        outcome: 'early_exit',
        early_exit_price: body.exit_price.toString(),
        early_exit_reason: body.reason,
        early_exit_zone_type: body.zone_type,
        actual_rr: actual_rr.toString(),
        closed_at: new Date(),
        human_notes: body.human_notes ?? current.human_notes,
      })
      .where(eq(signals.id, id))
      .returning();

    const updated = updatedRows[0];
    if (!updated) {
      throw new Error('Failed to record early exit');
    }

    const mapped = mapSignalFromDb(updated);

    if (this.io) {
      this.io.emit('signal:updated', {
        id: mapped.id,
        status: mapped.status,
        outcome: mapped.outcome,
        early_exit_price: mapped.early_exit_price,
        actual_rr: mapped.actual_rr,
        closed_at: mapped.closed_at,
      });
    }

    if (this.queues?.healthRecalc) {
      await this.queues.healthRecalc.add('HEALTH_RECALC', { strategyId: mapped.strategy_id });
    }

    if (this.queues?.exitValidation) {
      await this.queues.exitValidation.add('EXIT_VALIDATION', {
        signalId: mapped.id,
        exitPrice: body.exit_price,
        tpPrice: mapped.tp_price,
      });
    }

    // Queue AI exit analysis — runs after exit validation populates price_hit_tp_after data
    // 100ms delay ensures the exit validation job has a head start before AI reads the record
    if (config.AI_ENABLED && this.queues?.aiAnalysis) {
      try {
        await this.queues.aiAnalysis.add(
          'ANALYZE_EXIT',
          { signalId: mapped.id, type: 'exit' },
          { delay: 100, jobId: `ai-exit-${mapped.id}` }
        );
      } catch (queueErr) {
        // Queue failure must never block the early exit recording
        // eslint-disable-next-line no-console
        console.warn(`[SignalsService] Failed to queue AI exit analysis for signal ${mapped.id}:`, queueErr);
      }
    }

    await this.afterClose(mapped);
    await this.invalidateCache();
    return mapped;
  }

  async recordNotTaken(id: string, body: NotTakenBodyType): Promise<Signal> {
    const [current] = await this.dbClient
      .select()
      .from(signals)
      .where(eq(signals.id, id));

    if (!current) {
      throw AppError.notFound('Signal', id);
    }

    const currentStatus = STATUS_MAP_FROM_DB[current.status] || SignalStatus.Generated;
    const nextStatus = body.reason === 'missed' ? SignalStatus.NotTakenMissed : SignalStatus.NotTakenSkipped;

    if (!canTransitionTo(currentStatus, nextStatus)) {
      throw AppError.invalidTransition(currentStatus, nextStatus);
    }

    const updatedRows = await this.dbClient
      .update(signals)
      .set({
        status: STATUS_MAP_TO_DB[nextStatus],
        outcome: 'not_taken',
        not_taken_reason: body.reason,
        human_notes: body.notes ?? current.human_notes,
        closed_at: new Date(),
      })
      .where(eq(signals.id, id))
      .returning();

    const updated = updatedRows[0];
    if (!updated) {
      throw new Error('Failed to record not taken signal');
    }

    const mapped = mapSignalFromDb(updated);

    if (this.io) {
      this.io.emit('signal:updated', {
        id: mapped.id,
        status: mapped.status,
        outcome: mapped.outcome,
        not_taken_reason: mapped.not_taken_reason,
        closed_at: mapped.closed_at,
      });
    }

    if (this.queues?.skipValidation) {
      await this.queues.skipValidation.add('SKIP_VALIDATION', {
        signalId: mapped.id,
        tpPrice: mapped.tp_price,
      });
    }

    await this.invalidateCache();
    return mapped;
  }

  async manualValidate(id: string, body: ManualValidateBodyType): Promise<Signal> {
    const [current] = await this.dbClient
      .select()
      .from(signals)
      .where(eq(signals.id, id));

    if (!current) {
      throw AppError.notFound('Signal', id);
    }

    const currentStatus = STATUS_MAP_FROM_DB[current.status] || SignalStatus.Generated;

    // Manual validation is only allowed when system validation is null (inconclusive)
    // and the signal is in a terminal state that supports validation
    const isEarlyExit = currentStatus === SignalStatus.ClosedEarlyExit;
    const isNotTaken =
      currentStatus === SignalStatus.NotTakenMissed ||
      currentStatus === SignalStatus.NotTakenSkipped;

    if (!isEarlyExit && !isNotTaken) {
      throw new AppError(
        ErrorCode.CONFLICT,
        `Manual validation is only allowed on ClosedEarlyExit or NotTaken signals. Current status: ${currentStatus}`,
        409
      );
    }

    if (isEarlyExit && body.exit_correct !== undefined) {
      // Only allow if current exit_validated is null (inconclusive)
      if (current.exit_validated !== null) {
        throw new AppError(
          ErrorCode.CONFLICT,
          'Manual validation is only allowed when system validation is inconclusive (null). Exit is already validated.',
          409
        );
      }

      const reason = body.exit_correct
        ? 'Manual validation: price reversed — exit was correct.'
        : 'Manual validation: price hit TP after exit — exit was incorrect.';

      const updateData: Partial<typeof signals.$inferInsert> = {
        exit_validated: body.exit_correct,
        exit_validation_reason: body.notes
          ? `${reason} Notes: ${body.notes}`
          : reason,
      };

      // Also update signal_exit_analysis if it exists
      const [existingAnalysis] = await this.dbClient
        .select()
        .from(signalExitAnalysis)
        .where(eq(signalExitAnalysis.signal_id, id));

      if (existingAnalysis) {
        await this.dbClient
          .update(signalExitAnalysis)
          .set({
            exit_correct: body.exit_correct,
            validation_method: 'manual',
          })
          .where(eq(signalExitAnalysis.signal_id, id));
      } else {
        // Create a minimal exit analysis record for manual validation
        const entryPrice = parseFloat(current.entry_price);
        const exitPrice = current.early_exit_price ? parseFloat(current.early_exit_price) : entryPrice;
        const exit_r = current.actual_rr ? parseFloat(current.actual_rr.toString()) : 0;
        const tp_r = parseFloat(current.planned_rr.toString());

        await this.dbClient
          .insert(signalExitAnalysis)
          .values({
            signal_id: id,
            exit_price: exitPrice.toString(),
            exit_r: exit_r.toString(),
            tp_r: tp_r.toString(),
            exit_zone_type: current.early_exit_zone_type,
            exit_correct: body.exit_correct,
            validation_method: 'manual',
            price_hit_tp_after: !body.exit_correct,
          });
      }

      const updatedRows = await this.dbClient
        .update(signals)
        .set(updateData)
        .where(eq(signals.id, id))
        .returning();

      const updated = updatedRows[0];
      if (!updated) throw new Error('Failed to update signal');

      const mapped = mapSignalFromDb(updated);

      if (this.io) {
        this.io.emit('signal:updated', { id: mapped.id, exit_validated: mapped.exit_validated });
      }

      if (this.queues?.healthRecalc) {
        await this.queues.healthRecalc.add('HEALTH_RECALC', { strategyId: mapped.strategy_id });
      }

      return mapped;
    }

    if (isNotTaken && body.skip_validated !== undefined) {
      // Only allow if current skip_validated is null (inconclusive)
      if (current.skip_validated !== null) {
        throw new AppError(
          ErrorCode.CONFLICT,
          'Manual validation is only allowed when system validation is inconclusive (null). Skip is already validated.',
          409
        );
      }

      const reason = body.skip_validated
        ? 'Manual validation: price reversed — skip was correct.'
        : 'Manual validation: price hit TP — skip was wrong (valid trade missed).';

      const updateData: Partial<typeof signals.$inferInsert> = {
        skip_validated: body.skip_validated,
        human_notes: body.notes
          ? `${reason} Notes: ${body.notes}`
          : (current.human_notes ?? reason),
      };

      const updatedRows = await this.dbClient
        .update(signals)
        .set(updateData)
        .where(eq(signals.id, id))
        .returning();

      const updated = updatedRows[0];
      if (!updated) throw new Error('Failed to update signal');

      const mapped = mapSignalFromDb(updated);

      if (this.io) {
        this.io.emit('signal:updated', { id: mapped.id, skip_validated: mapped.skip_validated });
      }

      if (this.queues?.healthRecalc) {
        await this.queues.healthRecalc.add('HEALTH_RECALC', { strategyId: mapped.strategy_id });
      }

      return mapped;
    }

    throw new AppError(
      ErrorCode.CONFLICT,
      'Validation field does not match signal type. Use exit_correct for ClosedEarlyExit, skip_validated for NotTaken.',
      409
    );
  }

  async expireStale(): Promise<number> {
    const expiredRows = await this.dbClient
      .update(signals)
      .set({
        status: 'expired',
        outcome: 'expired',
        expired_at: new Date(),
        closed_at: new Date(),
      })
      .where(
        and(
          or(
            eq(signals.status, 'generated'),
            eq(signals.status, 'ai_analyzed'),
            eq(signals.status, 'pending_review')
          ),
          sql`${signals.triggered_at} + (${signals.expiry_minutes} * interval '1 minute') < NOW()`
        )
      )
      .returning();

    // Performance Optimization (STEP 50): Invalidate stale cache
    await this.invalidateCache();

    if (this.io) {
      for (const row of expiredRows) {
        const mapped = mapSignalFromDb(row);
        this.io.emit('signal:updated', {
          id: mapped.id,
          status: mapped.status,
          outcome: mapped.outcome,
          expired_at: mapped.expired_at,
        });
      }
    }

    return expiredRows.length;
  }

  async getStats(filters: { strategy_id?: string; pair?: string; type?: Array<'backtest' | 'paper' | 'live'>; days?: number | string }): Promise<Record<string, unknown>> {
    const cacheKey = `signals:stats:${this.hashObject(filters)}`;
    if (this.redis) {
      try {
        const cached = await this.redis.get(cacheKey);
        if (cached) {
          return JSON.parse(cached);
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[SignalsService] Cache read failed in getStats:', err);
      }
    }

    const conditions = [];

    if (filters.strategy_id) {
      conditions.push(eq(signals.strategy_id, filters.strategy_id));
    }
    if (filters.pair) {
      conditions.push(eq(signals.pair, filters.pair));
    }
    if (filters.type) {
      conditions.push(inArray(signals.type, filters.type));
    }
    if (filters.days && filters.days !== 'all') {
      const daysNum = typeof filters.days === 'string' ? parseInt(filters.days, 10) : filters.days;
      if (!isNaN(daysNum)) {
        const sinceDate = new Date();
        sinceDate.setDate(sinceDate.getDate() - daysNum);
        conditions.push(sql`${signals.triggered_at} >= ${sinceDate}`);
      }
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const summaryResult = await this.dbClient
      .select({
        total_count: sql<number>`count(*)::int`,
        win_count: sql<number>`count(case when ${signals.outcome} = 'win' then 1 end)::int`,
        loss_count: sql<number>`count(case when ${signals.outcome} = 'loss' then 1 end)::int`,
        avg_planned_rr: sql<number>`coalesce(avg(${signals.planned_rr}), 0)::float`,
        avg_actual_rr: sql<number>`coalesce(avg(case when ${signals.actual_rr} is not null then ${signals.actual_rr} end), 0)::float`,
        // V2 R-factor metrics
        r_capture_rate: sql<number>`coalesce(
          avg(case when ${signals.actual_rr} is not null and ${signals.planned_rr}::float > 0
            then ${signals.actual_rr}::float / ${signals.planned_rr}::float end), 0)::float`,
        missed_r_per_trade: sql<number>`coalesce(
          avg(case when ${signals.actual_rr} is not null and ${signals.planned_rr} is not null
            then ${signals.planned_rr}::float - ${signals.actual_rr}::float end), 0)::float`,
        avg_max_favorable_r: sql<number>`coalesce(avg(${signals.max_favorable_r}), 0)::float`,
        // V2 behavioral metrics
        early_exit_count: sql<number>`count(case when ${signals.outcome} = 'early_exit' then 1 end)::int`,
        early_exit_correct_count: sql<number>`count(case when ${signals.outcome} = 'early_exit' and ${signals.exit_validated} = true then 1 end)::int`,
        skip_count: sql<number>`count(case when ${signals.outcome} = 'not_taken' then 1 end)::int`,
        skip_correct_count: sql<number>`count(case when ${signals.outcome} = 'not_taken' and ${signals.skip_validated} = true then 1 end)::int`,
      })
      .from(signals)
      .where(whereClause);

    const summary = summaryResult[0] || {
      total_count: 0,
      win_count: 0,
      loss_count: 0,
      avg_planned_rr: 0,
      avg_actual_rr: 0,
      r_capture_rate: 0,
      missed_r_per_trade: 0,
      avg_max_favorable_r: 0,
      early_exit_count: 0,
      early_exit_correct_count: 0,
      skip_count: 0,
      skip_correct_count: 0,
    };

    const win_rate = summary.total_count > 0 ? summary.win_count / summary.total_count : 0;
    const profit_factor = summary.loss_count > 0
      ? (summary.win_count * summary.avg_actual_rr) / summary.loss_count
      : summary.win_count > 0 ? Number.POSITIVE_INFINITY : 0;
    const early_exit_accuracy = summary.early_exit_count > 0
      ? summary.early_exit_correct_count / summary.early_exit_count
      : 0;
    const skip_accuracy = summary.skip_count > 0
      ? summary.skip_correct_count / summary.skip_count
      : 0;

    const bySession = await this.dbClient
      .select({
        session: signals.session,
        total_count: sql<number>`count(*)::int`,
        win_count: sql<number>`count(case when ${signals.outcome} = 'win' then 1 end)::int`,
        loss_count: sql<number>`count(case when ${signals.outcome} = 'loss' then 1 end)::int`,
        avg_planned_rr: sql<number>`coalesce(avg(${signals.planned_rr}), 0)::float`,
        avg_actual_rr: sql<number>`coalesce(avg(case when ${signals.actual_rr} is not null then ${signals.actual_rr} end), 0)::float`,
      })
      .from(signals)
      .where(whereClause)
      .groupBy(signals.session);

    const byPair = await this.dbClient
      .select({
        pair: signals.pair,
        total_count: sql<number>`count(*)::int`,
        win_count: sql<number>`count(case when ${signals.outcome} = 'win' then 1 end)::int`,
        loss_count: sql<number>`count(case when ${signals.outcome} = 'loss' then 1 end)::int`,
        avg_planned_rr: sql<number>`coalesce(avg(${signals.planned_rr}), 0)::float`,
        avg_actual_rr: sql<number>`coalesce(avg(case when ${signals.actual_rr} is not null then ${signals.actual_rr} end), 0)::float`,
        early_exit_count: sql<number>`count(case when ${signals.outcome} = 'early_exit' then 1 end)::int`,
        early_exit_correct_count: sql<number>`count(case when ${signals.outcome} = 'early_exit' and ${signals.exit_validated} = true then 1 end)::int`,
        skip_count: sql<number>`count(case when ${signals.outcome} = 'not_taken' then 1 end)::int`,
        skip_correct_count: sql<number>`count(case when ${signals.outcome} = 'not_taken' and ${signals.skip_validated} = true then 1 end)::int`,
      })
      .from(signals)
      .where(whereClause)
      .groupBy(signals.pair);

    const byOutcome = await this.dbClient
      .select({
        outcome: signals.outcome,
        total_count: sql<number>`count(*)::int`,
        avg_planned_rr: sql<number>`coalesce(avg(${signals.planned_rr}), 0)::float`,
        avg_actual_rr: sql<number>`coalesce(avg(case when ${signals.actual_rr} is not null then ${signals.actual_rr} end), 0)::float`,
      })
      .from(signals)
      .where(whereClause)
      .groupBy(signals.outcome);

    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);
    const todayResult = await this.dbClient
      .select({ count: sql<number>`count(*)` })
      .from(signals)
      .where(gte(signals.triggered_at, todayStart));

    const pendingResult = await this.dbClient
      .select({ count: sql<number>`count(*)` })
      .from(signals)
      .where(
        or(
          eq(signals.status, 'pending_review'),
          eq(signals.status, 'generated'),
          eq(signals.status, 'ai_analyzed')
        )
      );

    const result = {
      summary: {
        total_count: summary.total_count,
        win_count: summary.win_count,
        loss_count: summary.loss_count,
        win_rate,
        profit_factor: Number.isFinite(profit_factor) ? profit_factor : 0,
        avg_planned_rr: summary.avg_planned_rr,
        avg_actual_rr: summary.avg_actual_rr,
        // V2 R-factor metrics
        r_capture_rate: Math.min(1, Math.max(0, summary.r_capture_rate)),
        missed_r_per_trade: Math.max(0, summary.missed_r_per_trade),
        avg_max_favorable_r: summary.avg_max_favorable_r,
        // V2 behavioral metrics
        early_exit_count: summary.early_exit_count,
        early_exit_accuracy,
        skip_count: summary.skip_count,
        skip_accuracy,
      },
      bySession: bySession.map((s) => ({
        session: s.session as Session,
        total_count: s.total_count,
        win_rate: s.total_count > 0 ? s.win_count / s.total_count : 0,
        avg_planned_rr: s.avg_planned_rr,
        avg_actual_rr: s.avg_actual_rr,
      })),
      byPair: byPair.map((p) => ({
        pair: p.pair,
        total_count: p.total_count,
        win_rate: p.total_count > 0 ? p.win_count / p.total_count : 0,
        avg_planned_rr: p.avg_planned_rr,
        avg_actual_rr: p.avg_actual_rr,
        early_exit_accuracy: p.early_exit_count > 0 ? p.early_exit_correct_count / p.early_exit_count : 0,
        skip_accuracy: p.skip_count > 0 ? p.skip_correct_count / p.skip_count : 0,
      })),
      byOutcome: byOutcome.map((o) => ({
        outcome: o.outcome as SignalOutcome,
        total_count: o.total_count,
        avg_planned_rr: o.avg_planned_rr,
        avg_actual_rr: o.avg_actual_rr,
      })),
      pending_count: Number(pendingResult[0]?.count ?? 0),
      today_count: Number(todayResult[0]?.count ?? 0),
    };

    if (this.redis) {
      try {
        await this.redis.setex(cacheKey, 300, JSON.stringify(result));
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[SignalsService] Cache write failed in getStats:', err);
      }
    }

    return result;
  }

  async getReplayData(id: string): Promise<{
    candles: Array<{
      time: string;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
    }>;
    signal: Signal;
    markers: Array<{
      time: string;
      position: 'aboveBar' | 'belowBar';
      color: string;
      text: string;
    }>;
  }> {
    // 1. Fetch signal from DB
    const [dbSignal] = await this.dbClient
      .select()
      .from(signals)
      .where(eq(signals.id, id));

    if (!dbSignal) {
      throw AppError.notFound('Signal', id);
    }

    const signal = mapSignalFromDb(dbSignal);

    // 2. Fetch strategy to inspect rules_json for timeframe
    const [strategy] = await this.dbClient
      .select()
      .from(strategies)
      .where(eq(strategies.id, signal.strategy_id));

    let timeframe = '1h'; // default
    if (strategy?.rules_json) {
      const rules = strategy.rules_json as { timeframes?: string[] };
      if (rules.timeframes && Array.isArray(rules.timeframes) && rules.timeframes.length > 0) {
        const firstTf = rules.timeframes[0];
        if (firstTf) {
          timeframe = firstTf.toLowerCase();
        }
      }
    }

    // 3. Define time window
    const triggeredAt = new Date(signal.triggered_at);
    const startTime = new Date(triggeredAt.getTime() - 48 * 60 * 60 * 1000);
    const endTime = signal.closed_at
      ? new Date(signal.closed_at)
      : new Date(triggeredAt.getTime() + 5 * 24 * 60 * 60 * 1000);

    // 4. Fetch market_data
    const dbCandles = await this.dbClient
      .select()
      .from(marketData)
      .where(
        and(
          eq(marketData.pair, signal.pair),
          eq(marketData.timeframe, timeframe),
          gte(marketData.time, startTime),
          lte(marketData.time, endTime)
        )
      )
      .orderBy(asc(marketData.time));

    // Fallback: If no candles found for preferred timeframe, try '1h' timeframe as fallback
    let finalCandles = dbCandles;
    if (dbCandles.length === 0 && timeframe !== '1h') {
      const fallbackCandles = await this.dbClient
        .select()
        .from(marketData)
        .where(
          and(
            eq(marketData.pair, signal.pair),
            eq(marketData.timeframe, '1h'),
            gte(marketData.time, startTime),
            lte(marketData.time, endTime)
          )
        )
        .orderBy(asc(marketData.time));
      if (fallbackCandles.length > 0) {
        finalCandles = fallbackCandles;
      }
    }

    const mappedCandles = finalCandles.map((c) => ({
      time: c.time.toISOString(),
      open: parseFloat(c.open),
      high: parseFloat(c.high),
      low: parseFloat(c.low),
      close: parseFloat(c.close),
      volume: parseFloat(c.volume),
    }));

    // 5. Generate markers aligned with candle times
    const findClosestCandleTime = (eventTime: Date | string | null | undefined): string | null => {
      if (!eventTime || finalCandles.length === 0) return null;
      const eventMs = new Date(eventTime).getTime();

      let bestCandle = null;
      for (const candle of finalCandles) {
        const candleMs = new Date(candle.time).getTime();
        if (candleMs <= eventMs) {
          bestCandle = candle;
        } else {
          break;
        }
      }

      if (!bestCandle) {
        bestCandle = finalCandles[0];
      }

      return bestCandle ? bestCandle.time.toISOString() : null;
    };

    const markers: Array<{
      time: string;
      position: 'aboveBar' | 'belowBar';
      color: string;
      text: string;
    }> = [];

    const direction = signal.tp_price > signal.entry_price ? 'long' : 'short';

    const triggeredTime = findClosestCandleTime(signal.triggered_at);
    if (triggeredTime) {
      markers.push({
        time: triggeredTime,
        position: direction === 'long' ? 'belowBar' : 'aboveBar',
        color: '#38BDF8', // blue
        text: 'Signal Generated',
      });
    }

    if (signal.executed_at) {
      const executedTime = findClosestCandleTime(signal.executed_at);
      if (executedTime) {
        markers.push({
          time: executedTime,
          position: direction === 'long' ? 'belowBar' : 'aboveBar',
          color: '#FBBF24', // amber
          text: 'Entry',
        });
      }
    }

    if (signal.closed_at) {
      const closedTime = findClosestCandleTime(signal.closed_at);
      if (closedTime) {
        let color = '#A3A3A3'; // neutral
        if (signal.outcome === 'win') color = '#34D399'; // green
        if (signal.outcome === 'loss') color = '#F87171'; // red
        if (signal.outcome === 'breakeven') color = '#FBBF24'; // amber

        markers.push({
          time: closedTime,
          position: direction === 'long' ? 'aboveBar' : 'belowBar',
          color,
          text: `Closed: ${signal.outcome || 'Outcome'}`,
        });
      }
    }

    return {
      candles: mappedCandles,
      signal,
      markers,
    };
  }
}
