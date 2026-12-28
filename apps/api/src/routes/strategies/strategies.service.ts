import { Strategy, StrategyStatus, AssetClass, PaginatedResponse, StrategyHealthMetrics } from '@quant-os/shared-types';
import { canTransitionTo } from '@quant-os/shared-utils';
import { sql, eq, and, or, isNull, desc, inArray } from 'drizzle-orm';
import { createHash } from 'crypto';
import Redis from 'ioredis';

import { db } from '../../db/client';
import { strategies, strategyHealth, signals, strategyStatusEnum } from '../../db/schema';
import { PromotionGateService } from '../../services/promotion-gate.service';
import { AppError } from '../../utils/typed-errors';

import {
  CreateStrategyBodyType,
  UpdateStrategyBodyType,
  TransitionStatusBodyType,
  StrategiesQueryParamsType,
} from './strategies.schema';

type StrategyStatusDb = (typeof strategyStatusEnum.enumValues)[number];

export const STATUS_MAP_TO_DB: Record<StrategyStatus, StrategyStatusDb> = {
  [StrategyStatus.Draft]: 'draft',
  [StrategyStatus.HistoricalPassed]: 'historical_passed',
  [StrategyStatus.ForwardTesting]: 'forward_testing',
  [StrategyStatus.LiveApproved]: 'live_approved',
  [StrategyStatus.Active]: 'active',
  [StrategyStatus.Degrading]: 'degrading',
  [StrategyStatus.UnderReview]: 'under_review',
  [StrategyStatus.Retired]: 'retired',
};

export const STATUS_MAP_FROM_DB: Record<string, StrategyStatus> = {
  draft: StrategyStatus.Draft,
  historical_passed: StrategyStatus.HistoricalPassed,
  forward_testing: StrategyStatus.ForwardTesting,
  live_approved: StrategyStatus.LiveApproved,
  active: StrategyStatus.Active,
  degrading: StrategyStatus.Degrading,
  under_review: StrategyStatus.UnderReview,
  retired: StrategyStatus.Retired,
};

/** Inferred DB row type from Drizzle schema */
type StrategyDbRow = typeof strategies.$inferSelect;

/** Inferred DB row type from Drizzle strategy health schema */
type StrategyHealthDbRow = typeof strategyHealth.$inferSelect;

export function mapStrategyFromDb(dbRow: StrategyDbRow): Strategy {
  return {
    id: dbRow.id,
    name: dbRow.name,
    description: dbRow.description ?? '',
    version: dbRow.version,
    status: STATUS_MAP_FROM_DB[dbRow.status] || StrategyStatus.Draft,
    rules_json: dbRow.rules_json as Record<string, unknown>,
    asset_classes: dbRow.asset_classes as AssetClass[],
    supported_pairs: dbRow.supported_pairs,
    sessions: dbRow.sessions ?? [],
    min_rr_to_generate: dbRow.min_rr_to_generate ? parseFloat(dbRow.min_rr_to_generate) : 2.0,
    preferred_rr: dbRow.preferred_rr ? parseFloat(dbRow.preferred_rr) : 3.0,
    signal_expiry_minutes: dbRow.signal_expiry_minutes,
    min_winrate: dbRow.min_winrate ? parseFloat(dbRow.min_winrate) : 0.45,
    min_profit_factor: dbRow.min_profit_factor ? parseFloat(dbRow.min_profit_factor) : 1.4,
    max_drawdown: dbRow.max_drawdown ? parseFloat(dbRow.max_drawdown) : 0.2,
    early_exit_allowed: dbRow.early_exit_allowed,
    r_capture_threshold: dbRow.r_capture_threshold ? parseFloat(dbRow.r_capture_threshold) : 0.65,
    parent_id: dbRow.parent_id,
    notes: dbRow.notes ?? '',
    created_at: dbRow.created_at instanceof Date ? dbRow.created_at.toISOString() : dbRow.created_at,
    updated_at: dbRow.updated_at instanceof Date ? dbRow.updated_at.toISOString() : dbRow.updated_at,
  };
}

export class StrategiesService {
  constructor(
    private readonly dbClient: typeof db,
    private readonly redis?: Redis | null
  ) {}

  private hashObject(obj: any): string {
    const sortedStr = JSON.stringify(obj, Object.keys(obj).sort());
    return createHash('sha256').update(sortedStr).digest('hex');
  }

  private async invalidateCache(id?: string): Promise<void> {
    if (this.redis) {
      try {
        if (id) {
          await this.redis.del(`strategy:${id}`);
        }
        const listKeys = await this.redis.keys('strategies:list:*');
        if (listKeys.length > 0) {
          await this.redis.del(...listKeys);
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[StrategiesService] Cache invalidation failed:', err);
      }
    }
  }

  async findAll(filters: StrategiesQueryParamsType): Promise<PaginatedResponse<Strategy>> {
    const cacheKey = `strategies:list:${this.hashObject(filters)}`;
    if (this.redis) {
      try {
        const cached = await this.redis.get(cacheKey);
        if (cached) {
          return JSON.parse(cached);
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[StrategiesService] Cache read failed in findAll:', err);
      }
    }

    const { status, asset_class, search, page, limit } = filters;

    const conditions = [isNull(strategies.deleted_at)];

    if (status && status.length > 0) {
      // status is always an array (StrategyStatusFilter dedupes). Use IN(...)
      // for a single SQL call.
      const dbStatuses = status.map((s) => STATUS_MAP_TO_DB[s]);
      if (dbStatuses.length === 1) {
        conditions.push(eq(strategies.status, dbStatuses[0]!));
      } else {
        conditions.push(inArray(strategies.status, dbStatuses));
      }
    }

    if (asset_class) {
      conditions.push(sql`${strategies.asset_classes} @> ARRAY[${asset_class}]::text[]`);
    }

    if (search) {
      conditions.push(
        sql`(${strategies.name} ILIKE ${`%${search}%`} OR ${strategies.description} ILIKE ${`%${search}%`})`
      );
    }

    // Get total count
    const countResult = await this.dbClient
      .select({ count: sql<number>`count(*)` })
      .from(strategies)
      .where(and(...conditions));

    const total = Number(countResult[0]?.count ?? 0);

    // Fetch paginated strategies
    const rows = await this.dbClient
      .select()
      .from(strategies)
      .where(and(...conditions))
      .limit(limit)
      .offset((page - 1) * limit)
      .orderBy(desc(strategies.created_at));

    const strategyIds = rows.map((r) => r.id);

    // Fetch health rows for these strategies and keep the latest calculated_at for each
    const healthMap: Record<string, StrategyHealthDbRow> = {};
    const lastSignalMap: Record<string, string> = {};
    
    if (strategyIds.length > 0) {
      const healthRows = await this.dbClient
        .select()
        .from(strategyHealth)
        .where(inArray(strategyHealth.strategy_id, strategyIds));

      for (const row of healthRows) {
        const existing = healthMap[row.strategy_id];
        if (!existing || new Date(row.calculated_at) > new Date(existing.calculated_at)) {
          healthMap[row.strategy_id] = row;
        }
      }

      // Fetch the latest signal's triggered_at for each strategy
      const latestSignals = await this.dbClient
        .select({
          strategy_id: signals.strategy_id,
          triggered_at: sql<Date>`max(${signals.triggered_at})`
        })
        .from(signals)
        .where(inArray(signals.strategy_id, strategyIds))
        .groupBy(signals.strategy_id);

      for (const row of latestSignals) {
        if (row.triggered_at) {
          lastSignalMap[row.strategy_id] = row.triggered_at instanceof Date 
            ? row.triggered_at.toISOString() 
            : new Date(row.triggered_at).toISOString();
        }
      }
    }

    const items = rows.map((strategy) => {
      const mapped = mapStrategyFromDb(strategy);
      const health = healthMap[strategy.id];
      if (health) {
        Object.assign(mapped, {
          health: {
            id: health.id,
            strategy_id: health.strategy_id,
            health_score: health.health_score ? parseFloat(health.health_score) : 0,
            win_rate: health.win_rate ? parseFloat(health.win_rate) : 0,
            r_capture_rate: health.r_capture_rate ? parseFloat(health.r_capture_rate) : 0,
            calculated_at: health.calculated_at instanceof Date ? health.calculated_at.toISOString() : health.calculated_at,
            is_degrading: health.is_degrading ?? false,
          },
        });
      }
      Object.assign(mapped, { last_signal_at: lastSignalMap[strategy.id] || null });
      return mapped;
    });

    // Apply sort after enrichment (health fields are only available post-join)
    const { sort } = filters;
    if (sort) {
      const [field, direction] = sort.split(':');
      if (field === 'health_score') {
        items.sort((a, b) => {
          const aScore = (a as typeof a & { health?: { health_score: number } }).health?.health_score ?? 0;
          const bScore = (b as typeof b & { health?: { health_score: number } }).health?.health_score ?? 0;
          return direction === 'desc' ? bScore - aScore : aScore - bScore;
        });
      }
    }

    const result = {
      items,
      total,
      page,
      limit,
    };

    if (this.redis) {
      try {
        await this.redis.setex(cacheKey, 30, JSON.stringify(result));
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[StrategiesService] Cache write failed in findAll:', err);
      }
    }

    return result;
  }

  async findById(id: string): Promise<Strategy> {
    if (this.redis) {
      try {
        const cached = await this.redis.get(`strategy:${id}`);
        if (cached) {
          return JSON.parse(cached);
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[StrategiesService] Cache read failed in findById:', err);
      }
    }

    const [row] = await this.dbClient
      .select()
      .from(strategies)
      .where(and(eq(strategies.id, id), isNull(strategies.deleted_at)));

    if (!row) {
      throw AppError.notFound('Strategy', id);
    }

    const result = mapStrategyFromDb(row);

    if (this.redis) {
      try {
        await this.redis.setex(`strategy:${id}`, 60, JSON.stringify(result));
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[StrategiesService] Cache write failed in findById:', err);
      }
    }

    return result;
  }

  async findVersionHistory(id: string): Promise<Strategy[]> {
    // Check if the strategy exists first
    const current = await this.dbClient
      .select()
      .from(strategies)
      .where(and(eq(strategies.id, id), isNull(strategies.deleted_at)))
      .then((r) => r[0]);

    if (!current) {
      throw AppError.notFound('Strategy', id);
    }

    // Walk up to find the root parent
    let root = current;
    while (root.parent_id) {
      const parent = await this.dbClient
        .select()
        .from(strategies)
        .where(and(eq(strategies.id, root.parent_id), isNull(strategies.deleted_at)))
        .then((r) => r[0]);

      if (!parent) {
        break;
      }
      root = parent;
    }

    // Walk down from the root version to collect all versions in order
    const history = [root];
    let currentChild = root;
    // Walk down the version chain; guard against pathological cycles with MAX_VERSIONS
    const MAX_VERSIONS = 1000;
    let versionDepth = 0;
    let continueWalk = true;
    while (continueWalk && versionDepth < MAX_VERSIONS) {
      const child = await this.dbClient
        .select()
        .from(strategies)
        .where(and(eq(strategies.parent_id, currentChild.id), isNull(strategies.deleted_at)))
        .then((r) => r[0]);

      if (!child) {
        continueWalk = false;
      } else {
        history.push(child);
        currentChild = child;
        versionDepth++;
      }
    }

    return history.map(mapStrategyFromDb);
  }

  async findLatestHealth(id: string): Promise<StrategyHealthMetrics | null> {
    // Check if strategy exists first
    const strategy = await this.dbClient
      .select()
      .from(strategies)
      .where(and(eq(strategies.id, id), isNull(strategies.deleted_at)))
      .then((r) => r[0]);

    if (!strategy) {
      throw AppError.notFound('Strategy', id);
    }

    const [health] = await this.dbClient
      .select()
      .from(strategyHealth)
      .where(eq(strategyHealth.strategy_id, id))
      .orderBy(desc(strategyHealth.calculated_at))
      .limit(1);

    if (!health) {
      return null;
    }

    return {
      ...health,
      calculated_at: health.calculated_at instanceof Date ? health.calculated_at.toISOString() : health.calculated_at,
      win_rate: health.win_rate ? parseFloat(health.win_rate) : 0,
      profit_factor: health.profit_factor ? parseFloat(health.profit_factor) : 0,
      max_drawdown: health.max_drawdown ? parseFloat(health.max_drawdown) : 0,
      avg_rr: health.avg_rr ? parseFloat(health.avg_rr) : 0,
      backtest_wr: health.backtest_wr ? parseFloat(health.backtest_wr) : 0,
      live_wr: health.live_wr ? parseFloat(health.live_wr) : 0,
      deviation: health.deviation ? parseFloat(health.deviation) : 0,
      health_score: health.health_score ? parseFloat(health.health_score) : 0,
      avg_planned_rr: health.avg_planned_rr ? parseFloat(health.avg_planned_rr) : 0,
      avg_actual_rr: health.avg_actual_rr ? parseFloat(health.avg_actual_rr) : 0,
      r_capture_rate: health.r_capture_rate ? parseFloat(health.r_capture_rate) : 0,
      early_exit_count: health.early_exit_count ?? 0,
      early_exit_accuracy: health.early_exit_accuracy ? parseFloat(health.early_exit_accuracy) : 0,
      skip_count: health.skip_count ?? 0,
      skip_accuracy: health.skip_accuracy ? parseFloat(health.skip_accuracy) : 0,
      expired_count: health.expired_count ?? 0,
      expired_tp_hit_rate: health.expired_tp_hit_rate ? parseFloat(health.expired_tp_hit_rate) : 0,
      avg_max_favorable_r: health.avg_max_favorable_r ? parseFloat(health.avg_max_favorable_r) : 0,
      missed_r_per_trade: health.missed_r_per_trade ? parseFloat(health.missed_r_per_trade) : 0,
    };
  }

  async findHealthHistory(id: string, limit: number = 50): Promise<StrategyHealthMetrics[]> {
    // Check if strategy exists first
    const strategy = await this.dbClient
      .select()
      .from(strategies)
      .where(and(eq(strategies.id, id), isNull(strategies.deleted_at)))
      .then((r) => r[0]);

    if (!strategy) {
      throw AppError.notFound('Strategy', id);
    }

    const rows = await this.dbClient
      .select()
      .from(strategyHealth)
      .where(eq(strategyHealth.strategy_id, id))
      .orderBy(desc(strategyHealth.calculated_at))
      .limit(limit);

    return rows.map((health) => ({
      ...health,
      calculated_at: health.calculated_at instanceof Date ? health.calculated_at.toISOString() : health.calculated_at,
      win_rate: health.win_rate ? parseFloat(health.win_rate) : 0,
      profit_factor: health.profit_factor ? parseFloat(health.profit_factor) : 0,
      max_drawdown: health.max_drawdown ? parseFloat(health.max_drawdown) : 0,
      avg_rr: health.avg_rr ? parseFloat(health.avg_rr) : 0,
      backtest_wr: health.backtest_wr ? parseFloat(health.backtest_wr) : 0,
      live_wr: health.live_wr ? parseFloat(health.live_wr) : 0,
      deviation: health.deviation ? parseFloat(health.deviation) : 0,
      health_score: health.health_score ? parseFloat(health.health_score) : 0,
      avg_planned_rr: health.avg_planned_rr ? parseFloat(health.avg_planned_rr) : 0,
      avg_actual_rr: health.avg_actual_rr ? parseFloat(health.avg_actual_rr) : 0,
      r_capture_rate: health.r_capture_rate ? parseFloat(health.r_capture_rate) : 0,
      early_exit_count: health.early_exit_count ?? 0,
      early_exit_accuracy: health.early_exit_accuracy ? parseFloat(health.early_exit_accuracy) : 0,
      skip_count: health.skip_count ?? 0,
      skip_accuracy: health.skip_accuracy ? parseFloat(health.skip_accuracy) : 0,
      expired_count: health.expired_count ?? 0,
      expired_tp_hit_rate: health.expired_tp_hit_rate ? parseFloat(health.expired_tp_hit_rate) : 0,
      avg_max_favorable_r: health.avg_max_favorable_r ? parseFloat(health.avg_max_favorable_r) : 0,
      missed_r_per_trade: health.missed_r_per_trade ? parseFloat(health.missed_r_per_trade) : 0,
    }));
  }

  async create(input: CreateStrategyBodyType): Promise<Strategy> {
    const [inserted] = await this.dbClient
      .insert(strategies)
      .values({
        name: input.name,
        description: input.description ?? null,
        version: 1,
        status: 'draft',
        rules_json: input.rules_json,
        asset_classes: input.asset_classes,
        supported_pairs: input.supported_pairs,
        sessions: input.sessions ?? null,
        min_rr_to_generate: input.min_rr_to_generate.toString(),
        preferred_rr: input.preferred_rr.toString(),
        signal_expiry_minutes: input.signal_expiry_minutes,
        min_winrate: input.min_winrate.toString(),
        min_profit_factor: input.min_profit_factor.toString(),
        max_drawdown: input.max_drawdown.toString(),
        early_exit_allowed: input.early_exit_allowed,
        r_capture_threshold: input.r_capture_threshold.toString(),
        parent_id: input.parent_id ?? null,
        notes: input.notes ?? null,
      })
      .returning();

    if (!inserted) {
      throw new Error('Failed to insert strategy');
    }

    const result = mapStrategyFromDb(inserted);
    await this.invalidateCache();
    return result;
  }

  async update(id: string, input: UpdateStrategyBodyType): Promise<Strategy> {
    const current = await this.dbClient
      .select()
      .from(strategies)
      .where(and(eq(strategies.id, id), isNull(strategies.deleted_at)))
      .then((r) => r[0]);

    if (!current) {
      throw AppError.notFound('Strategy', id);
    }

    // Check if another row has parent_id = this id (meaning this is a non-latest version)
    const child = await this.dbClient
      .select()
      .from(strategies)
      .where(and(eq(strategies.parent_id, id), isNull(strategies.deleted_at)))
      .then((r) => r[0]);

    if (child) {
      throw AppError.conflict('Cannot update a non-latest strategy version');
    }

    // Check if logic fields changed
    const assetClassesChanged =
      input.asset_classes &&
      (current.asset_classes.length !== input.asset_classes.length ||
        !input.asset_classes.every((val) => current.asset_classes.includes(val)));

    const supportedPairsChanged =
      input.supported_pairs &&
      (current.supported_pairs.length !== input.supported_pairs.length ||
        !input.supported_pairs.every((val) => current.supported_pairs.includes(val)));

    const rulesJsonChanged =
      input.rules_json &&
      JSON.stringify(current.rules_json) !== JSON.stringify(input.rules_json);

    const shouldCreateNewVersion = !!(assetClassesChanged || supportedPairsChanged || rulesJsonChanged);

    if (shouldCreateNewVersion) {
      // Insert new version
      const [newVersion] = await this.dbClient
        .insert(strategies)
        .values({
          name: input.name ?? current.name,
          description: input.description !== undefined ? input.description : current.description,
          version: current.version + 1,
          status: 'draft', // resets to draft for a new version
          rules_json: input.rules_json ?? current.rules_json,
          asset_classes: input.asset_classes ?? current.asset_classes,
          supported_pairs: input.supported_pairs ?? current.supported_pairs,
          sessions: input.sessions !== undefined ? input.sessions : current.sessions,
          min_rr_to_generate: input.min_rr_to_generate !== undefined ? input.min_rr_to_generate.toString() : current.min_rr_to_generate,
          preferred_rr: input.preferred_rr !== undefined ? input.preferred_rr.toString() : current.preferred_rr,
          signal_expiry_minutes: input.signal_expiry_minutes !== undefined ? input.signal_expiry_minutes : current.signal_expiry_minutes,
          min_winrate: input.min_winrate !== undefined ? input.min_winrate.toString() : current.min_winrate,
          min_profit_factor: input.min_profit_factor !== undefined ? input.min_profit_factor.toString() : current.min_profit_factor,
          max_drawdown: input.max_drawdown !== undefined ? input.max_drawdown.toString() : current.max_drawdown,
          early_exit_allowed: input.early_exit_allowed !== undefined ? input.early_exit_allowed : current.early_exit_allowed,
          r_capture_threshold: input.r_capture_threshold !== undefined ? input.r_capture_threshold.toString() : current.r_capture_threshold,
          parent_id: current.id,
          notes: input.versioning_note ?? input.notes ?? current.notes,
        })
        .returning();

      if (!newVersion) {
        throw new Error('Failed to insert new strategy version');
      }

      const result = mapStrategyFromDb(newVersion);
      await this.invalidateCache(id);
      return result;
    } else {
      // Update in place
      const updateData: Partial<StrategyDbRow> & { updated_at: Date } = {
        updated_at: new Date(),
      };

      if (input.name !== undefined) updateData.name = input.name;
      if (input.description !== undefined) updateData.description = input.description;
      if (input.notes !== undefined) updateData.notes = input.notes;
      if (input.sessions !== undefined) updateData.sessions = input.sessions;
      if (input.min_rr_to_generate !== undefined) updateData.min_rr_to_generate = input.min_rr_to_generate.toString();
      if (input.preferred_rr !== undefined) updateData.preferred_rr = input.preferred_rr.toString();
      if (input.signal_expiry_minutes !== undefined) updateData.signal_expiry_minutes = input.signal_expiry_minutes;
      if (input.min_winrate !== undefined) updateData.min_winrate = input.min_winrate.toString();
      if (input.min_profit_factor !== undefined) updateData.min_profit_factor = input.min_profit_factor.toString();
      if (input.max_drawdown !== undefined) updateData.max_drawdown = input.max_drawdown.toString();
      if (input.early_exit_allowed !== undefined) updateData.early_exit_allowed = input.early_exit_allowed;
      if (input.r_capture_threshold !== undefined) updateData.r_capture_threshold = input.r_capture_threshold.toString();

      const [updated] = await this.dbClient
        .update(strategies)
        .set(updateData)
        .where(eq(strategies.id, id))
        .returning();

      if (!updated) {
        throw new Error('Failed to update strategy');
      }

      const result = mapStrategyFromDb(updated);
      await this.invalidateCache(id);
      return result;
    }
  }

  async transitionStatus(id: string, body: TransitionStatusBodyType): Promise<Strategy> {
    const current = await this.dbClient
      .select()
      .from(strategies)
      .where(and(eq(strategies.id, id), isNull(strategies.deleted_at)))
      .then((r) => r[0]);

    if (!current) {
      throw AppError.notFound('Strategy', id);
    }

    const currentStatus = STATUS_MAP_FROM_DB[current.status] || StrategyStatus.Draft;
    const nextStatus = body.new_status;

    if (!canTransitionTo(currentStatus, nextStatus)) {
      throw AppError.invalidTransition(currentStatus, nextStatus);
    }
    await new PromotionGateService(this.dbClient).assertAllowed(current, nextStatus);

    const updatedNotes = body.notes
      ? current.notes
        ? `${current.notes}\n[Transition to ${nextStatus}]: ${body.notes}`
        : `[Transition to ${nextStatus}]: ${body.notes}`
      : current.notes;

    const [updated] = await this.dbClient
      .update(strategies)
      .set({
        status: STATUS_MAP_TO_DB[nextStatus],
        notes: updatedNotes,
        updated_at: new Date(),
      })
      .where(eq(strategies.id, id))
      .returning();

    if (!updated) {
      throw new Error('Failed to transition strategy status');
    }

    const result = mapStrategyFromDb(updated);
    await this.invalidateCache(id);
    return result;
  }

  async softDelete(id: string): Promise<void> {
    const current = await this.dbClient
      .select()
      .from(strategies)
      .where(and(eq(strategies.id, id), isNull(strategies.deleted_at)))
      .then((r) => r[0]);

    if (!current) {
      throw AppError.notFound('Strategy', id);
    }

    await this.dbClient
      .update(strategies)
      .set({ deleted_at: new Date() })
      .where(eq(strategies.id, id));

    await this.invalidateCache(id);
  }

  async getStats(): Promise<{ activeStrategies: number; degradingStrategies: number; systemHealth: number }> {
    const activeResult = await this.dbClient
      .select({ count: sql<number>`count(*)` })
      .from(strategies)
      .where(and(eq(strategies.status, 'active'), isNull(strategies.deleted_at)));

    const degradingResult = await this.dbClient
      .select({ count: sql<number>`count(*)` })
      .from(strategies)
      .where(and(eq(strategies.status, 'degrading'), isNull(strategies.deleted_at)));

    const activeStrategiesRows = await this.dbClient
      .select({ id: strategies.id })
      .from(strategies)
      .where(
        and(
          or(eq(strategies.status, 'active'), eq(strategies.status, 'degrading')),
          isNull(strategies.deleted_at)
        )
      );

    const activeStrategyIds = activeStrategiesRows.map((r) => r.id);

    let systemHealth = 100;
    if (activeStrategyIds.length > 0) {
      const healthRows = await this.dbClient
        .select()
        .from(strategyHealth)
        .where(inArray(strategyHealth.strategy_id, activeStrategyIds));

      const healthMap: Record<string, { calculated_at: Date; health_score: number }> = {};
      for (const row of healthRows) {
        const calcAt = new Date(row.calculated_at);
        const existing = healthMap[row.strategy_id];
        if (!existing || calcAt > existing.calculated_at) {
          healthMap[row.strategy_id] = {
            calculated_at: calcAt,
            health_score: row.health_score ? parseFloat(row.health_score) : 0,
          };
        }
      }

      const scores = Object.values(healthMap).map((h) => h.health_score);
      if (scores.length > 0) {
        const sum = scores.reduce((a, b) => a + b, 0);
        systemHealth = Math.round(sum / scores.length);
      }
    }

    return {
      activeStrategies: Number(activeResult[0]?.count ?? 0),
      degradingStrategies: Number(degradingResult[0]?.count ?? 0),
      systemHealth,
    };
  }
}
