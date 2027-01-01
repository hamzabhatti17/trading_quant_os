import { CRYPTO_PAIRS, type ExchangeOverview, type ExchangeTrade } from '@quant-os/shared-types';
import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm';

import { db } from '../../db/client';
import { exchangeAccount, exchangeTrades, signals, strategies } from '../../db/schema';
import { AppError } from '../../utils/typed-errors';
import { logger } from '../../utils/logger';
import { audit } from '../audit.service';
import { RiskService } from '../risk/risk.service';
import { decrypt, encrypt, secretsAvailable } from '../secrets';
import { telegram } from '../telegram.service';

import {
  BinanceTestnet, ExchangeError, Fill, NO_SUCH_ORDER, Position, RECV_WINDOW_MS, Side, UnknownOutcome, WOULD_TRIGGER,
} from './binance-testnet';
import { orderId, planEntry, toUnit } from './order-math';

/**
 * Repeats paper trades on the Binance testnet and keeps every position protected.
 *
 * All steps can be repeated: the row is written before the order is sent, ids come
 * from the signal, and each pass compares our rows with what the exchange says.
 * A restart or a lost answer at any point is picked up by the next pass.
 */

/** Every tradable pair; one the testnet does not list is refused when its rules are looked up. */
export const PAIRS: string[] = [...CRYPTO_PAIRS];
const PASS_MS = 5_000;
/** Without open trades, only look at the account this often. */
const IDLE_MS = 60_000;
/** A paper trade older than this is not repeated: the price has moved on. */
const MAX_SIGNAL_AGE_MS = 60_000;
/** After this an order the exchange does not know can no longer arrive. */
const LOST_AFTER_MS = RECV_WINDOW_MS + 10_000;
const UNPROTECTED_MAX_MS = 20_000;
/** The paper trade ended; give the exchange's own stop or target time to do the same. */
const FOLLOW_AFTER_MS = 120_000;
const SETTLE_MAX_MS = 120_000;
const MAX_CLOSE_TRIES = 99;

type Row = typeof exchangeTrades.$inferSelect;
type Account = typeof exchangeAccount.$inferSelect;
const PURPOSE = { key: 'exchange:key', secret: 'exchange:secret' };

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const text = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 180);
const exitSide = (d: 'long' | 'short'): Side => (d === 'long' ? 'SELL' : 'BUY');
const entrySide = (d: 'long' | 'short'): Side => (d === 'long' ? 'BUY' : 'SELL');

class Executor {
  private timer: NodeJS.Timeout | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private waiting = false;
  private lastLook = 0;
  /** Since when an open trade has had no confirmed stop. */
  private bare = new Map<string, number>();
  private problem: string | null = null;
  private funds: { balance: number; available: number } | null = null;

  // ── Running ────────────────────────────────────────────────────────────────

  start(): void {
    this.timer ??= setInterval(() => this.wake(), PASS_MS);
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Run a pass soon. At most one waits behind the one that is running. */
  wake(): void {
    if (this.waiting) return;
    this.waiting = true;
    void this.alone(async () => {
      this.waiting = false;
      await this.pass();
    }).catch((err: unknown) => logger.error({ err: text(err) }, 'Exchange pass failed'));
  }

  /** Passes, closing everything and account changes never overlap. */
  private alone<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** For the monitor: null when all is well or nothing is connected. */
  health(): string | null {
    return this.problem;
  }

  // ── Account ────────────────────────────────────────────────────────────────

  private async account(): Promise<Account> {
    await db.insert(exchangeAccount).values({ id: 1 }).onConflictDoNothing();
    const [row] = await db.select().from(exchangeAccount).where(eq(exchangeAccount.id, 1));
    return row!;
  }
  private async setAccount(values: Partial<Account>): Promise<void> {
    await db.update(exchangeAccount).set(values).where(eq(exchangeAccount.id, 1));
  }
  private client(account: Account): BinanceTestnet | null {
    if (!account.key_enc || !account.secret_enc) return null;
    return new BinanceTestnet(decrypt(account.key_enc, PURPOSE.key), decrypt(account.secret_enc, PURPOSE.secret));
  }
  private active(): Promise<Row[]> {
    return db.select().from(exchangeTrades).where(inArray(exchangeTrades.state, ['sent', 'open']));
  }

  connect(key: string, secret: string, actor: string): Promise<void> {
    return this.alone(async () => {
      await this.account();
      if ((await this.active()).length > 0) throw AppError.conflict('Close the open testnet trades first');
      const client = new BinanceTestnet(key, secret);
      try {
        await client.prepareAccount();
        this.funds = await client.balance();
      } catch (err) {
        throw AppError.conflict(`The testnet did not accept this key: ${text(err)}`);
      }
      await this.setAccount({
        key_enc: encrypt(key, PURPOSE.key), secret_enc: encrypt(secret, PURPOSE.secret), key_hint: key.slice(-4),
        enabled: false, frozen_reason: null,
      });
      this.problem = null;
      await this.note('setting', actor, `Binance testnet connected, key ending ${key.slice(-4)}`);
    });
  }

  disconnect(actor: string): Promise<void> {
    return this.alone(async () => {
      if ((await this.active()).length > 0) throw AppError.conflict('Close the open testnet trades first');
      await this.setAccount({ key_enc: null, secret_enc: null, key_hint: null, enabled: false, frozen_reason: null });
      this.problem = null;
      this.funds = null;
      await this.note('setting', actor, 'Binance testnet disconnected, keys deleted');
    });
  }

  async configure(enabled: boolean, strategyIds: string[], actor: string): Promise<void> {
    const account = await this.account();
    if (enabled && !account.key_enc) throw AppError.conflict('Connect the testnet first');
    await this.setAccount({
      enabled, strategy_ids: strategyIds, enabled_at: enabled && !account.enabled ? new Date() : account.enabled_at,
    });
    const names = strategyIds.length === 0 ? [] : await db
      .select({ name: strategies.name }).from(strategies).where(inArray(strategies.id, strategyIds));
    await this.note('setting', actor, `Testnet orders ${enabled ? 'on' : 'off'} for: ${names.map((n) => n.name).join(', ') || 'no strategy'}`);
  }

  async unfreeze(reason: string, actor: string): Promise<void> {
    await this.setAccount({ frozen_reason: null });
    await this.note('setting', actor, `Testnet orders allowed again: ${reason}`);
  }

  private async freeze(reason: string): Promise<void> {
    const changed = await db.update(exchangeAccount).set({ frozen_reason: reason })
      .where(and(eq(exchangeAccount.id, 1), isNull(exchangeAccount.frozen_reason))).returning({ id: exchangeAccount.id });
    if (changed.length > 0) await this.note('alert', 'exchange', `No new testnet orders: ${reason}`, undefined, '🧊');
  }

  private async note(kind: 'order' | 'alert' | 'setting', actor: string, message: string, row?: Row, icon = '🧪'): Promise<void> {
    await audit({ kind, actor, message, pair: row?.pair, signal_id: row?.signal_id });
    telegram.alert(`${icon} ${message}`);
  }

  // ── One pass ───────────────────────────────────────────────────────────────

  private async pass(): Promise<void> {
    const account = await this.account();
    if (!account.key_enc) return;

    try {
      const client = this.client(account)!;
      const rows = await this.active();
      const fresh = account.enabled && !account.frozen_reason ? await this.newSignals(account) : [];
      if (rows.length === 0 && fresh.length === 0 && Date.now() - this.lastLook < IDLE_MS) return;

      const positions = await client.positions();
      for (const row of rows) await this.step(client, row, positions.find((p) => p.symbol === row.pair));
      await this.findStrangers(positions, rows);
      for (const signal of fresh) await this.open(client, signal);

      if (Date.now() - this.lastLook >= IDLE_MS) this.funds = await client.balance();
      this.lastLook = Date.now();
      this.problem = null;
    } catch (err) {
      this.problem = text(err);
      this.lastLook = Date.now();
      logger.warn({ problem: this.problem }, 'Testnet pass stopped, trying again');
    }
  }

  /** A position nobody here opened means our picture of the account is wrong. */
  private async findStrangers(positions: Position[], rows: Row[]): Promise<void> {
    for (const p of positions) {
      if (rows.some((r) => r.pair === p.symbol)) continue;
      // It may have been settled or filled after `rows` was read.
      const [recent] = await db.select({ id: exchangeTrades.id }).from(exchangeTrades).where(and(
        eq(exchangeTrades.pair, p.symbol), gt(exchangeTrades.closed_at, new Date(Date.now() - 30_000))));
      if (!recent) await this.freeze(`${p.symbol} has a position of ${Number(p.positionAmt)} that Quant OS did not open`);
    }
  }

  // ── Opening ────────────────────────────────────────────────────────────────

  private newSignals(account: Account) {
    if (account.strategy_ids.length === 0 || !account.enabled_at) return Promise.resolve([]);
    const since = new Date(Math.max(account.enabled_at.getTime(), Date.now() - MAX_SIGNAL_AGE_MS));
    return db.select({ signal: signals }).from(signals)
      .leftJoin(exchangeTrades, eq(exchangeTrades.signal_id, signals.id))
      .where(and(
        eq(signals.type, 'paper'), eq(signals.status, 'executed'), inArray(signals.pair, PAIRS),
        inArray(signals.strategy_id, account.strategy_ids), gt(signals.executed_at, since), isNull(exchangeTrades.id)))
      .then((rows) => rows.map((r) => r.signal));
  }

  private async open(client: BinanceTestnet, signal: typeof signals.$inferSelect): Promise<void> {
    const [entry, stop, target] = [signal.entry_price, signal.sl_price, signal.tp_price].map(Number) as [number, number, number];
    const direction = target > entry ? 'long' as const : 'short' as const;
    const base = { signal_id: signal.id, pair: signal.pair, direction, sl_price: String(stop), tp_price: String(target) };
    const refuse = async (reason: string): Promise<void> => {
      const [row] = await db.insert(exchangeTrades)
        .values({ ...base, state: 'rejected', note: reason, closed_at: new Date() }).onConflictDoNothing().returning();
      if (row) await this.note('order', 'exchange', `Testnet ${signal.pair} ${direction} not sent: ${reason}`, row, '🚫');
    };

    const state = await new RiskService().state();
    const limits = await new RiskService().limits();
    if (state.halted) return refuse(`Kill switch: ${state.halt_reason}`);
    if ((await this.active()).some((r) => r.pair === signal.pair)) return refuse('A testnet trade is already open on this pair');
    if ((await client.positions()).some((p) => p.symbol === signal.pair)) return refuse('The account already has a position on this pair');

    let plan;
    try {
      const rules = await client.symbolRules(signal.pair);
      const { available } = await client.balance();
      plan = planEntry({
        direction, entry, stop, target, rules, available,
        mark: await client.markPrice(signal.pair),
        risk: (limits.capital * Number(signal.risk_pct ?? limits.risk_per_trade_pct)) / 100,
        maxDriftR: limits.max_entry_drift_r,
      });
      if (typeof plan === 'string') return refuse(plan);
      await client.prepareSymbol(signal.pair, plan.leverage);
    } catch (err) {
      if (err instanceof ExchangeError) return refuse(text(err));
      throw err; // no answer yet: the next pass tries again while the signal is fresh
    }

    const [row] = await db.insert(exchangeTrades).values({
      ...base, state: 'sent', qty: plan.qty, leverage: plan.leverage, limit_price: plan.limit,
      sl_price: plan.stop, tp_price: plan.target, sent_at: new Date(),
    }).onConflictDoNothing().returning();
    if (!row) return;

    try {
      await client.enter(row.pair, entrySide(direction), plan.qty, plan.limit, orderId(signal.id, 'e'));
    } catch (err) {
      if (err instanceof ExchangeError) return this.reject(row, text(err));
      logger.warn({ pair: row.pair, problem: text(err) }, 'No clear answer to the entry order; asking the exchange');
    }
    await this.checkEntry(client, row);
  }

  private async reject(row: Row, reason: string): Promise<void> {
    await this.save(row, { state: 'rejected', note: reason, closed_at: new Date() });
    await this.note('order', 'exchange', `Testnet ${row.pair} ${row.direction} not opened: ${reason}`, row, '🚫');
  }

  private async save(row: Row, values: Partial<Row>): Promise<void> {
    Object.assign(row, values);
    await db.update(exchangeTrades).set(values).where(eq(exchangeTrades.id, row.id));
  }

  /** What became of the entry order? Never sends it again. */
  private async checkEntry(client: BinanceTestnet, row: Row): Promise<void> {
    let order;
    try {
      order = await client.order(row.pair, orderId(row.signal_id, 'e'));
    } catch (err) {
      if (!(err instanceof ExchangeError) || err.code !== NO_SUCH_ORDER) throw err;
      if (Date.now() - row.sent_at.getTime() > LOST_AFTER_MS) await this.reject(row, 'The order never reached the exchange');
      return;
    }
    if (order.status === 'NEW' || order.status === 'PARTIALLY_FILLED') return;
    if (Number(order.executedQty) === 0) return this.reject(row, `Not filled at ${Number(row.limit_price)} or better`);

    const fills = await client.fills(row.pair, { orderId: order.orderId }).catch(() => [] as Fill[]);
    await this.save(row, {
      state: 'open', filled_qty: order.executedQty, entry_price: order.avgPrice,
      filled_at: new Date(fills[0]?.time ?? Date.now()), first_trade_id: fills[0] ? String(fills[0].id) : null,
    });
    await this.protect(client, row);
    await this.note('order', 'exchange',
      `Testnet ${row.pair} ${row.direction} opened: ${Number(order.executedQty)} at ${Number(order.avgPrice)}, `
      + `stop ${row.stop_on_exchange ? `${Number(row.sl_price)} on the exchange` : 'NOT CONFIRMED YET'}`, row);
  }

  // ── Holding ────────────────────────────────────────────────────────────────

  private async step(client: BinanceTestnet, row: Row, position: Position | undefined): Promise<void> {
    if (row.state === 'sent') return this.checkEntry(client, row);

    const amount = Number(position?.positionAmt ?? 0);
    if (amount === 0) return this.settle(client, row);
    if (row.flat_at) await this.save(row, { flat_at: null });
    if (amount > 0 !== (row.direction === 'long') || Math.abs(Math.abs(amount) - Number(row.filled_qty)) > 1e-9) {
      await this.freeze(`${row.pair} position is ${amount}, expected ${row.direction} ${Number(row.filled_qty)}`);
    }

    if (!row.close_reason) await this.protect(client, row);
    if (!row.close_reason) {
      const liquidation = Number(position!.liquidationPrice);
      const stop = Number(row.sl_price);
      if (liquidation > 0 && (row.direction === 'long' ? liquidation >= stop : liquidation <= stop)) {
        await this.save(row, { close_reason: `Liquidation at ${liquidation} would come before the stop` });
      } else if (await this.paperEnded(row)) {
        await this.save(row, { close_reason: 'The paper trade ended' });
      }
    }
    if (row.close_reason) await this.close(client, row, amount);
  }

  private async paperEnded(row: Row): Promise<boolean> {
    const [signal] = await db.select({ at: signals.closed_at }).from(signals).where(eq(signals.id, row.signal_id));
    return !!signal?.at && Date.now() - signal.at.getTime() > FOLLOW_AFTER_MS;
  }

  /** Make sure the stop and the target are on the exchange; without a stop the position is closed. */
  private async protect(client: BinanceTestnet, row: Row): Promise<void> {
    const legs = [
      { type: 'STOP_MARKET' as const, id: orderId(row.signal_id, 's'), price: row.sl_price, name: 'stop' },
      { type: 'TAKE_PROFIT_MARKET' as const, id: orderId(row.signal_id, 't'), price: row.tp_price, name: 'target' },
    ];
    let open: string[] | null = null;
    try {
      open = (await client.openAlgoOrders()).filter((o) => o.symbol === row.pair).map((o) => o.clientAlgoId);
    } catch (err) {
      logger.warn({ pair: row.pair, problem: text(err) }, 'Could not list the protective orders');
    }

    let stopThere = false;
    for (const leg of legs) {
      let there = open?.includes(leg.id) ?? false;
      if (!there) {
        try {
          await client.protect(row.pair, exitSide(row.direction), leg.type, leg.price, leg.id);
          there = true;
        } catch (err) {
          if (err instanceof ExchangeError && err.code === WOULD_TRIGGER) {
            await this.save(row, { close_reason: `Price is already past the ${leg.name}` });
            return;
          }
          logger.warn({ pair: row.pair, leg: leg.name, problem: text(err) }, 'Protective order not confirmed');
        }
      }
      if (leg.name === 'stop') stopThere = there;
    }

    if (stopThere !== row.stop_on_exchange) await this.save(row, { stop_on_exchange: stopThere });
    if (stopThere) this.bare.delete(row.id);
    else if (open) { // without the list, a refused stop may simply be there already
      const since = this.bare.get(row.id) ?? Date.now();
      this.bare.set(row.id, since);
      if (Date.now() - since > UNPROTECTED_MAX_MS) {
        await this.save(row, { close_reason: 'The stop could not be placed' });
        await this.note('alert', 'exchange', `Testnet ${row.pair}: the stop could not be placed, closing the position`, row, '🔴');
      }
    }
  }

  private async close(client: BinanceTestnet, row: Row, amount: number): Promise<void> {
    if (row.close_tries >= MAX_CLOSE_TRIES) {
      await this.freeze(`${row.pair} could not be closed after ${MAX_CLOSE_TRIES} tries. Close it on the exchange.`);
      return;
    }
    // Reduce-only: a repeat after a lost answer cannot open a position the other way.
    await this.save(row, { close_tries: row.close_tries + 1 });
    const rules = await client.symbolRules(row.pair);
    const qty = toUnit(Math.min(Math.abs(amount), rules.maxMarketQty), rules.step, 'floor');
    await client.reduce(row.pair, amount > 0 ? 'SELL' : 'BUY', qty, orderId(row.signal_id, `c${row.close_tries}`))
      .catch((err: unknown) => logger.warn({ pair: row.pair, problem: text(err) }, 'Close order not confirmed'));
  }

  // ── Closing the books ──────────────────────────────────────────────────────

  private async settle(client: BinanceTestnet, row: Row): Promise<void> {
    if (!row.flat_at) await this.save(row, { flat_at: new Date() });
    const waited = Date.now() - row.flat_at!.getTime();

    const first = row.first_trade_id
      ?? String((await client.fills(row.pair, { orderId: (await client.order(row.pair, orderId(row.signal_id, 'e'))).orderId }))[0]?.id ?? '');
    const fills = first ? await client.fills(row.pair, { fromId: first }) : [];
    const exits: Fill[] = [];
    let left = Number(row.filled_qty);
    for (const f of fills) {
      if (f.side !== exitSide(row.direction) || left <= 1e-9) continue;
      exits.push(f);
      left -= Number(f.qty);
    }
    // The fills can appear a moment after the position is gone.
    if (left > 1e-9 && waited < SETTLE_MAX_MS) return;

    await client.cancelAll(row.pair); // the leg that was not used
    if (left > 1e-9) {
      await this.save(row, { state: 'closed', closed_at: new Date(), stop_on_exchange: false, exit_reason: 'unknown', note: 'The exit fills were not found' });
      await this.note('alert', 'exchange', `Testnet ${row.pair} is closed but its result is unknown`, row, '⚠️');
      return;
    }

    const last = exits[exits.length - 1]!;
    const entries = fills.filter((f) => f.side === entrySide(row.direction) && f.time <= last.time);
    const fees = [...entries, ...exits].reduce((sum, f) => sum + Number(f.commission), 0);
    const gross = exits.reduce((sum, f) => sum + Number(f.realizedPnl), 0);
    const funding = await client.funding(row.pair, row.filled_at ?? row.sent_at);
    const qty = exits.reduce((sum, f) => sum + Number(f.qty), 0);
    const exit = exits.reduce((sum, f) => sum + Number(f.price) * Number(f.qty), 0) / qty;
    const pnl = gross - fees + funding;
    const reason = await this.exitReason(client, row, last.orderId);

    await this.save(row, {
      state: 'closed', closed_at: new Date(last.time), exit_price: String(exit), pnl: String(pnl),
      exit_reason: reason, stop_on_exchange: false,
    });
    this.bare.delete(row.id);
    await this.note('order', 'exchange',
      `Testnet ${row.pair} ${row.direction} closed at ${Number(exit.toFixed(4))} (${reason}): ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} USDT after fees`, row);
  }

  private async exitReason(client: BinanceTestnet, row: Row, exchangeOrderId: number): Promise<string> {
    for (const [leg, name] of [['s', 'stop'], ['t', 'target']] as const) {
      const order = await client.algoOrder(orderId(row.signal_id, leg)).catch((err: unknown) => {
        if (err instanceof ExchangeError) return null;
        throw err;
      });
      if (order?.actualOrderId && String(order.actualOrderId) === String(exchangeOrderId)) return name;
    }
    return row.close_reason ?? 'closed on the exchange';
  }

  // ── Emergency ──────────────────────────────────────────────────────────────

  /** Kill switch on, then every position and order on the account gone, checked with the exchange. */
  async closeAll(reason: string, actor: string): Promise<{ left: string[] }> {
    await new RiskService().halt(reason, actor);
    await db.update(exchangeTrades).set({ close_reason: `Closed by ${actor}`.slice(0, 200) })
      .where(inArray(exchangeTrades.state, ['sent', 'open']));
    return this.alone(async () => {
      const client = this.client(await this.account());
      if (!client) throw AppError.conflict('The testnet is not connected');
      await this.note('order', actor, `Closing every testnet position: ${reason}`, undefined, '🛑');

      let left: string[] = ['not checked'];
      for (let round = 0; round < 6 && left.length > 0; round++) {
        if (round > 0) await sleep(1_500);
        try {
          for (const row of await this.active()) if (row.state === 'sent') await this.checkEntry(client, row);
          for (const p of await client.positions()) {
            const amount = Number(p.positionAmt);
            const rules = await client.symbolRules(p.symbol);
            const qty = toUnit(Math.min(Math.abs(amount), rules.maxMarketQty), rules.step, 'floor');
            await client.reduce(p.symbol, amount > 0 ? 'SELL' : 'BUY', qty, `qall${Date.now()}`)
              .catch((err: unknown) => logger.warn({ pair: p.symbol, problem: text(err) }, 'Close order not confirmed'));
          }
          const positions = await client.positions();
          // Stops stay until their position is gone.
          const orders = new Set([...await client.openAlgoOrders(), ...await client.openOrders()].map((o) => o.symbol));
          for (const symbol of orders) if (!positions.some((p) => p.symbol === symbol)) await client.cancelAll(symbol);
          left = positions.map((p) => `${p.symbol} ${Number(p.positionAmt)}`);
          if ((await this.active()).some((r) => r.state === 'sent')) left.push('an order without an answer');
        } catch (err) {
          left = [text(err)];
        }
      }
      if (left.length > 0) await this.note('alert', actor, `NOT everything is closed: ${left.join(', ')}. Check the exchange.`, undefined, '🔴');
      else await this.note('order', actor, 'Every testnet position is closed', undefined, '✅');
      this.lastLook = 0;
      return { left };
    });
  }

  // ── The page ───────────────────────────────────────────────────────────────

  async overview(): Promise<ExchangeOverview> {
    const account = await this.account();
    const candidates = await db
      .select({ id: strategies.id, name: strategies.name, status: strategies.status, pairs: strategies.supported_pairs })
      .from(strategies)
      .where(and(isNull(strategies.deleted_at), inArray(strategies.status, ['forward_testing', 'live_approved', 'active'])));
    const rows = await db.select({ t: exchangeTrades, s: signals, name: strategies.name }).from(exchangeTrades)
      .innerJoin(signals, eq(signals.id, exchangeTrades.signal_id))
      .innerJoin(strategies, eq(strategies.id, signals.strategy_id))
      .orderBy(desc(exchangeTrades.sent_at)).limit(100);
    const num = (x: string | null): number | null => (x === null ? null : Number(x));

    const trades = rows.map(({ t, s, name }): ExchangeTrade => {
      const [planned, stop] = [Number(s.entry_price), Number(s.sl_price)];
      const side = t.direction === 'long' ? 1 : -1;
      const distance = Math.abs(planned - stop);
      const entry = num(t.entry_price);
      const pnl = num(t.pnl);
      return {
        id: t.id, signal_id: t.signal_id, strategy_name: name, pair: t.pair, direction: t.direction, state: t.state,
        qty: num(t.filled_qty) ?? num(t.qty), leverage: t.leverage, planned_entry: planned, entry_price: entry,
        exit_price: num(t.exit_price), sl_price: Number(t.sl_price), tp_price: Number(t.tp_price),
        exit_reason: t.exit_reason, stop_on_exchange: t.stop_on_exchange, pnl,
        slippage_r: entry === null ? null : ((entry - planned) * side) / distance,
        paper_r: num(s.actual_rr),
        exchange_r: pnl === null || !t.filled_qty ? null : pnl / (Number(t.filled_qty) * distance),
        note: t.note ?? (t.state === 'open' ? t.close_reason : null),
        sent_at: t.sent_at.toISOString(),
        fill_ms: t.filled_at ? t.filled_at.getTime() - t.sent_at.getTime() : null,
        closed_at: t.closed_at?.toISOString() ?? null,
      };
    });

    return {
      configured: secretsAvailable(), connected: !!account.key_enc, key_hint: account.key_hint, enabled: account.enabled,
      frozen_reason: account.frozen_reason, problem: this.problem,
      checked_at: this.lastLook ? new Date(this.lastLook).toISOString() : null,
      balance: this.funds?.balance ?? null, available: this.funds?.available ?? null,
      strategies: candidates.filter((c) => c.pairs.some((p) => PAIRS.includes(p)))
        .map(({ id, name, status }) => ({ id, name, status, selected: account.strategy_ids.includes(id) })),
      trades,
    };
  }
}

export const executor = new Executor();
