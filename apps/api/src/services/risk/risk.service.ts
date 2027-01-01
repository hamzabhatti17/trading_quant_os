import type { RiskBook, RiskDecision, RiskLimits, RiskOverview, RiskPosition, StrategyRisk } from '@quant-os/shared-types';
import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '../../db/client';
import { riskState, signals, strategies } from '../../db/schema';
import { audit, auditedSince } from '../audit.service';
import { newsService } from '../news/news.service';
import { PromotionGateService } from '../promotion-gate.service';
import { telegram } from '../telegram.service';

import {
  accountState,
  AccountState,
  Candidate,
  ClosedTrade,
  dayStart,
  decide,
  DEFAULT_LIMITS,
  driftOf,
  equityCurve,
  exposureOf,
  haltReason,
  lossesInRow,
  MarketState,
  openR,
  OpenTrade,
} from './risk-math';

/** A connection or an open transaction. */
export type Db = Pick<typeof db, 'select' | 'insert' | 'update' | 'execute'>;

const BOOKS: RiskBook[] = ['paper', 'live'];
/** Held while a trade is checked and saved, so two cannot pass on the same free slot. */
const GATE_LOCK = 7_205_001;
/** An order book row older than this is not the current market. */
const BOOK_MAX_AGE_S = 15;
/** Futures rows arrive once a minute; older than this the futures feed has stopped. */
const MARK_MAX_AGE_S = 180;

const positive = (max: number) => z.number().positive().max(max);
export const RiskLimitsBody = z.object({
  capital: positive(1e9),
  risk_per_trade_pct: positive(5),
  max_daily_loss_pct: positive(50),
  max_weekly_loss_pct: positive(50),
  max_drawdown_pct: positive(80),
  max_open_positions: z.number().int().min(1).max(50),
  max_same_direction: z.number().int().min(1).max(50),
  max_exposure: positive(20),
  max_losses_in_row: z.number().int().min(2).max(100),
  max_price_age_seconds: z.number().int().min(10).max(3600),
  max_entry_drift_r: positive(1),
  max_spread_pct: positive(5),
  max_mark_gap_pct: positive(20),
  news_blackout: z.boolean(),
});

type StateRow = typeof riskState.$inferSelect;
interface OpenRow extends OpenTrade {
  row: typeof signals.$inferSelect;
  strategy_name: string;
  price: number | null;
}

const limitsOf = (state: StateRow): RiskLimits => ({ ...DEFAULT_LIMITS, ...state.limits });
const signed = (x: number, digits = 2): string => `${x >= 0 ? '+' : ''}${x.toFixed(digits)}`;

export async function lockGate(tx: Db): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${GATE_LOCK})`);
}

export class RiskService {
  constructor(private readonly conn: Db = db) {}

  // ── Reading ────────────────────────────────────────────────────────────────

  async state(): Promise<StateRow> {
    const read = () => this.conn.select().from(riskState).where(eq(riskState.id, 1));
    let [row] = await read();
    if (!row) {
      await this.conn.insert(riskState).values({ id: 1 }).onConflictDoNothing();
      [row] = await read();
    }
    return row!;
  }

  private async closedTrades(book: RiskBook, limits: RiskLimits): Promise<ClosedTrade[]> {
    const rows = await this.conn
      .select({ strategy_id: signals.strategy_id, r: signals.actual_rr, risk: signals.risk_pct, at: signals.closed_at })
      .from(signals)
      .where(and(
        eq(signals.type, book),
        inArray(signals.status, ['closed_win', 'closed_loss', 'closed_early_exit', 'closed_breakeven']),
        isNotNull(signals.actual_rr),
        isNotNull(signals.closed_at)
      ))
      .orderBy(asc(signals.closed_at));
    return rows.map((t) => ({
      strategy_id: t.strategy_id,
      r: Number(t.r),
      risk_pct: t.risk === null ? limits.risk_per_trade_pct : Number(t.risk),
      closed_at: t.at!,
    }));
  }

  /** Newest finished 1m or 5m candle, and how overdue the next one is. */
  private async latestPrice(pair: string): Promise<MarketState['price']> {
    const result = await this.conn.execute<{ close: string; late: string }>(sql`
      SELECT close, EXTRACT(EPOCH FROM now() - time)
             - 2 * CASE timeframe WHEN '1m' THEN 60 ELSE 300 END AS late
      FROM market_data
      WHERE pair = ${pair} AND timeframe IN ('1m', '5m') AND time > now() - interval '1 day'
      ORDER BY time + CASE timeframe WHEN '1m' THEN interval '1 minute' ELSE interval '5 minutes' END DESC
      LIMIT 1`);
    const row = result.rows[0];
    return row ? { value: Number(row.close), late_seconds: Number(row.late) } : null;
  }

  private async spread(pair: string): Promise<MarketState['spread']> {
    const result = await this.conn.execute<{ spread_pct: number | null; age: string }>(sql`
      SELECT spread_pct, EXTRACT(EPOCH FROM now() - time) AS age
      FROM order_flow_1s WHERE pair = ${pair} ORDER BY time DESC LIMIT 1`);
    const row = result.rows[0];
    if (!row) return null;
    const fresh = Number(row.age) <= BOOK_MAX_AGE_S && row.spread_pct !== null;
    return { pct: fresh ? Number(row.spread_pct) * 100 : null };
  }

  /** Newest futures mark price; a minute row is known at its end, and the engine writes it a few seconds later. */
  private async mark(pair: string): Promise<MarketState['mark']> {
    const result = await this.conn.execute<{ mark_price: number; age: string }>(sql`
      SELECT mark_price, EXTRACT(EPOCH FROM now() - (time + interval '1 minute')) AS age
      FROM derivatives_1m
      WHERE pair = ${pair} AND mark_seconds > 0 AND time > now() - interval '1 day'
      ORDER BY time DESC LIMIT 1`);
    const row = result.rows[0];
    if (!row) return null;
    return { price: Number(row.age) <= MARK_MAX_AGE_S ? Number(row.mark_price) : null };
  }

  /** Trades that were approved or entered and have no result yet. */
  private async openTrades(book: RiskBook, limits: RiskLimits, exceptId?: string): Promise<OpenRow[]> {
    const rows = await this.conn
      .select({ row: signals, strategy_name: strategies.name })
      .from(signals)
      .innerJoin(strategies, eq(strategies.id, signals.strategy_id))
      .where(and(
        eq(signals.type, book),
        inArray(signals.status, ['approved', 'executed']),
        isNull(signals.closed_at),
        exceptId ? ne(signals.id, exceptId) : undefined
      ))
      .orderBy(asc(signals.triggered_at));

    const open: OpenRow[] = [];
    for (const { row, strategy_name } of rows) {
      const entry = Number(row.entry_price);
      const stop = Number(row.sl_price);
      const direction = Number(row.tp_price) > entry ? 'long' : 'short';
      const risk_pct = row.risk_pct === null ? limits.risk_per_trade_pct : Number(row.risk_pct);
      const price = (await this.latestPrice(row.pair))?.value ?? null;
      open.push({
        row,
        strategy_name,
        pair: row.pair,
        asset_class: row.asset_class,
        direction,
        risk_pct,
        price,
        r: price === null || row.status !== 'executed' ? 0 : openR(direction, entry, stop, price),
        exposure: exposureOf(entry, stop, risk_pct),
      });
    }
    return open;
  }

  // ── The pre-trade gate ─────────────────────────────────────────────────────

  async evaluate(book: RiskBook, strategyId: string, candidate: Candidate, exceptId?: string): Promise<RiskDecision> {
    const state = await this.state();
    const limits = limitsOf(state);
    const closed = await this.closedTrades(book, limits);
    const open = await this.openTrades(book, limits, exceptId);
    const strategy = state.strategies[strategyId];
    const news = await newsService.assess(candidate.pair).catch(() => null);

    return decide({
      candidate,
      limits,
      halt: { halted: state.halted, reason: state.halt_reason },
      strategy: { paused: strategy?.paused ?? false, reason: strategy?.reason ?? null },
      account: accountState(closed, open, new Date(), state.resumed_at),
      open,
      market: {
        price: await this.latestPrice(candidate.pair),
        spread: await this.spread(candidate.pair),
        mark: await this.mark(candidate.pair),
        news: news && { safe: news.safe, verdict: news.verdict },
      },
    });
  }

  async limits(): Promise<RiskLimits> {
    return limitsOf(await this.state());
  }

  async riskPerTrade(): Promise<number> {
    return limitsOf(await this.state()).risk_per_trade_pct;
  }

  // ── Breakers ───────────────────────────────────────────────────────────────

  /** Halt trading or pause a strategy when a limit is reached. Runs every minute and after every close. */
  async enforce(): Promise<void> {
    const state = await this.state();
    const limits = limitsOf(state);
    const now = new Date();

    for (const book of BOOKS) {
      const closed = await this.closedTrades(book, limits);
      const open = await this.openTrades(book, limits);
      if (closed.length === 0 && open.length === 0) continue;
      const account = accountState(closed, open, now, state.resumed_at);

      const reason = haltReason(account, limits);
      if (reason) await this.halt(`${reason} (${book})`, 'risk engine');

      if (-account.daily_pct >= limits.max_daily_loss_pct) {
        await this.warnOnce(`daily_loss:${book}`, dayStart(now),
          `Daily loss limit reached (${book}): ${account.daily_pct.toFixed(1)}%. No new trades until 00:00 UTC.`);
      }

      for (const id of new Set(closed.map((t) => t.strategy_id))) {
        const known = state.strategies[id];
        if (known?.paused) continue;
        const losses = lossesInRow(closed.filter((t) => t.strategy_id === id), known ? new Date(known.at) : null);
        if (losses >= limits.max_losses_in_row) {
          await this.setStrategyPaused(id, true, `${losses} losses in a row (${book})`, 'risk engine');
        }
      }
    }
  }

  private async warnOnce(key: string, since: Date, message: string, strategy_id?: string): Promise<void> {
    if (await auditedSince(key, since)) return;
    await audit({ kind: 'alert', actor: 'risk engine', message, strategy_id, detail: { key } });
    telegram.alert(`⚠️ ${message}`);
  }

  async halt(reason: string, actor: string): Promise<void> {
    await this.state();
    // Only the call that changes the switch reports it.
    const changed = await this.conn
      .update(riskState)
      .set({ halted: true, halt_reason: reason, halted_at: new Date(), halted_by: actor })
      .where(and(eq(riskState.id, 1), eq(riskState.halted, false)))
      .returning({ id: riskState.id });
    if (changed.length === 0) return;
    await audit({ kind: 'kill_switch', actor, message: `Kill switch ON: ${reason}` });
    telegram.alert(`🛑 Kill switch ON: ${reason}\nNo new trades. Open paper trades keep their stop and target.`);
  }

  async resume(note: string, actor: string): Promise<void> {
    const changed = await this.conn
      .update(riskState)
      .set({ halted: false, halt_reason: null, halted_at: null, halted_by: null, resumed_at: new Date() })
      .where(and(eq(riskState.id, 1), eq(riskState.halted, true)))
      .returning({ id: riskState.id });
    if (changed.length === 0) return;
    await audit({ kind: 'kill_switch', actor, message: `Kill switch OFF: ${note}` });
    telegram.alert(`✅ Kill switch OFF: ${note}\nTrading may resume.`);
  }

  async setStrategyPaused(id: string, paused: boolean, reason: string, actor: string): Promise<void> {
    await this.state();
    const entry = { [id]: { paused, reason: paused ? reason : null, at: new Date().toISOString() } };
    await this.conn
      .update(riskState)
      .set({ strategies: sql`${riskState.strategies} || ${JSON.stringify(entry)}::jsonb` })
      .where(eq(riskState.id, 1));
    const [row] = await this.conn.select({ name: strategies.name }).from(strategies).where(eq(strategies.id, id));
    const message = `${row?.name ?? id} ${paused ? 'paused' : 'resumed'}: ${reason}`;
    await audit({ kind: 'strategy', actor, message, strategy_id: id });
    telegram.alert(`${paused ? '⏸️' : '▶️'} ${message}`);
  }

  async setLimits(next: RiskLimits, actor: string): Promise<void> {
    const before = limitsOf(await this.state());
    const changes = (Object.keys(next) as Array<keyof RiskLimits>)
      .filter((k) => next[k] !== before[k])
      .map((k) => `${k} ${before[k]} → ${next[k]}`);
    if (changes.length === 0) return;
    await this.conn.update(riskState).set({ limits: next }).where(eq(riskState.id, 1));
    await audit({
      kind: 'setting', actor, message: `Risk limits changed: ${changes.join(', ')}`,
      detail: { before, after: next },
    });
    telegram.alert(`⚙️ Risk limits changed by ${actor}: ${changes.join(', ')}`);
  }

  // ── Strategies ─────────────────────────────────────────────────────────────

  private async strategyRisk(state: StateRow, closed: ClosedTrade[]): Promise<StrategyRisk[]> {
    const rows = await this.conn
      .select({ id: strategies.id, name: strategies.name, status: strategies.status })
      .from(strategies)
      .where(and(
        isNull(strategies.deleted_at),
        inArray(strategies.status, ['forward_testing', 'live_approved', 'active', 'degrading'])
      ))
      .orderBy(asc(strategies.name));

    const gate = new PromotionGateService(db);
    const result: StrategyRisk[] = [];
    for (const s of rows) {
      const { paper } = await gate.evaluate(s.id);
      const known = state.strategies[s.id];
      result.push({
        ...s,
        paused: known?.paused ?? false,
        paused_reason: known?.reason ?? null,
        closed_trades: paper.closed_trades,
        net_r: paper.net_r,
        win_rate: paper.win_rate,
        backtest_win_rate: paper.backtest_win_rate,
        losses_in_row: lossesInRow(closed.filter((t) => t.strategy_id === s.id), known ? new Date(known.at) : null),
        drift: driftOf(Math.round(paper.win_rate * paper.closed_trades), paper.closed_trades, paper.backtest_win_rate),
      });
    }
    return result;
  }

  /** Warn, at most weekly, about a strategy that does much worse on paper than in its backtest. */
  async checkDrift(): Promise<void> {
    const state = await this.state();
    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    for (const s of await this.strategyRisk(state, [])) {
      if (s.drift !== 'warning') continue;
      await this.warnOnce(`drift:${s.id}`, weekAgo,
        `${s.name} is doing worse than its backtest: ${(s.win_rate * 100).toFixed(0)}% wins in ${s.closed_trades} paper trades, `
        + `backtest ${(s.backtest_win_rate * 100).toFixed(0)}% (${signed(s.net_r)}R).`, s.id);
    }
  }

  // ── The Risk page ──────────────────────────────────────────────────────────

  async overview(book: RiskBook): Promise<RiskOverview> {
    const state = await this.state();
    const limits = limitsOf(state);
    const closed = await this.closedTrades(book, limits);
    const open = await this.openTrades(book, limits);
    const account: AccountState = accountState(closed, open, new Date(), state.resumed_at);
    const money = (percent: number): number => (limits.capital * percent) / 100;

    const positions: RiskPosition[] = open.map((t) => ({
      signal_id: t.row.id,
      strategy_id: t.row.strategy_id,
      strategy_name: t.strategy_name,
      pair: t.pair,
      direction: t.direction,
      entry_price: Number(t.row.entry_price),
      sl_price: Number(t.row.sl_price),
      tp_price: Number(t.row.tp_price),
      price: t.price,
      r: t.price === null ? null : t.r,
      risk_pct: t.risk_pct,
      notional: limits.capital * t.exposure,
      pnl: t.price === null ? null : money(t.r * t.risk_pct),
      opened_at: (t.row.executed_at ?? t.row.triggered_at).toISOString(),
    }));

    return {
      book,
      limits,
      halt: {
        halted: state.halted,
        reason: state.halt_reason,
        at: state.halted_at?.toISOString() ?? null,
        by: state.halted_by,
      },
      equity: limits.capital + money(account.realised_pct + account.open_pct),
      realised_pnl: money(account.realised_pct),
      open_pnl: money(account.open_pct),
      closed_trades: closed.length,
      daily_pct: account.daily_pct,
      weekly_pct: account.weekly_pct,
      drawdown_pct: account.drawdown_pct,
      exposure: open.reduce((sum, t) => sum + t.exposure, 0),
      positions,
      curve: equityCurve(closed, limits.capital),
      strategies: await this.strategyRisk(state, closed),
      telegram: {
        configured: telegram.configured,
        linked: !!state.telegram_chat_id,
        chat_name: state.telegram_chat_name,
      },
    };
  }
}
