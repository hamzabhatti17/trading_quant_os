import { isTradablePair, type EquityPoint, type GateCheck, type RiskDecision, type RiskLimits } from '@quant-os/shared-types';

/**
 * The arithmetic of the risk engine: no database, no clock, so it can be tested
 * on its own. Results are in percent of the starting capital: a trade that risked
 * 1 % and lost 1R counts as -1. Results are added up, not compounded.
 */

export const DEFAULT_LIMITS: RiskLimits = {
  capital: 10_000,
  risk_per_trade_pct: 1,
  max_daily_loss_pct: 3,
  max_weekly_loss_pct: 6,
  max_drawdown_pct: 20,
  max_open_positions: 3,
  max_same_direction: 2,
  max_exposure: 3,
  max_losses_in_row: 10,
  max_price_age_seconds: 120,
  max_entry_drift_r: 0.25,
  max_spread_pct: 0.05,
  max_mark_gap_pct: 1,
  news_blackout: true,
};

export interface ClosedTrade {
  strategy_id: string;
  r: number;
  risk_pct: number;
  closed_at: Date;
}

export interface OpenTrade {
  pair: string;
  asset_class: string;
  direction: 'long' | 'short';
  risk_pct: number;
  /** Open result in R; 0 when there is no recent price. */
  r: number;
  /** Position value as a multiple of the starting capital. */
  exposure: number;
}

export interface Candidate {
  pair: string;
  asset_class: string;
  direction: 'long' | 'short';
  entry_price: number;
  sl_price: number;
}

export function dayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Monday 00:00 UTC. */
export function weekStart(now: Date): Date {
  const day = dayStart(now);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day;
}

/** Position value as a multiple of the capital when `riskPct` is lost at the stop. */
export function exposureOf(entry: number, stop: number, riskPct: number): number {
  const distance = Math.abs(entry - stop) / entry;
  return distance > 0 ? riskPct / 100 / distance : Infinity;
}

export function openR(direction: 'long' | 'short', entry: number, stop: number, price: number): number {
  const side = direction === 'long' ? 1 : -1;
  const risk = (entry - stop) * side;
  return risk > 0 ? ((price - entry) * side) / risk : 0;
}

export interface AccountState {
  daily_pct: number;
  weekly_pct: number;
  drawdown_pct: number;
  realised_pct: number;
  open_pct: number;
}

/**
 * Losses today, this week and from the highest equity, open trades included.
 * After an admin resumes trading, the week and the drawdown start again there;
 * the daily loss does not, so resuming never lifts the day's limit.
 */
export function accountState(
  closed: ClosedTrade[],
  open: OpenTrade[],
  now: Date,
  resumedAt: Date | null
): AccountState {
  const sorted = [...closed].sort((a, b) => a.closed_at.getTime() - b.closed_at.getTime());
  const day = dayStart(now);
  const week = weekStart(now);
  const weekFrom = resumedAt && resumedAt > week ? resumedAt : week;

  let equity = 100;
  let peak = 100;
  let daily = 0;
  let weekly = 0;
  for (const t of sorted) {
    const pct = t.r * t.risk_pct;
    if (resumedAt && t.closed_at < resumedAt) peak = equity + pct;
    equity += pct;
    peak = Math.max(peak, equity);
    if (t.closed_at >= day) daily += pct;
    if (t.closed_at >= weekFrom) weekly += pct;
  }

  const openPct = open.reduce((sum, t) => sum + t.r * t.risk_pct, 0);
  const now_equity = equity + openPct;
  return {
    daily_pct: daily + openPct,
    weekly_pct: weekly + openPct,
    drawdown_pct: peak > 0 ? Math.max(0, ((peak - now_equity) / peak) * 100) : 100,
    realised_pct: equity - 100,
    open_pct: openPct,
  };
}

export function equityCurve(closed: ClosedTrade[], capital: number): EquityPoint[] {
  const sorted = [...closed].sort((a, b) => a.closed_at.getTime() - b.closed_at.getTime());
  let equity = 100;
  let peak = 100;
  return sorted.map((t) => {
    equity += t.r * t.risk_pct;
    peak = Math.max(peak, equity);
    return {
      at: t.closed_at.toISOString(),
      equity: (capital * equity) / 100,
      drawdown_pct: ((peak - equity) / peak) * 100,
    };
  });
}

/** Losses since the last win, counting only trades closed after `since`. */
export function lossesInRow(closed: ClosedTrade[], since: Date | null): number {
  const sorted = [...closed].sort((a, b) => b.closed_at.getTime() - a.closed_at.getTime());
  let n = 0;
  for (const t of sorted) {
    if (t.r > 0 || (since && t.closed_at < since)) break;
    n += 1;
  }
  return n;
}

/** Chance of at most `wins` wins in `n` trades when each wins with probability `p`. */
export function chanceOfAtMost(wins: number, n: number, p: number): number {
  if (p <= 0) return 1;
  if (p >= 1) return wins >= n ? 1 : 0;
  let term = Math.pow(1 - p, n);
  let sum = term;
  for (let k = 1; k <= wins; k += 1) {
    term *= ((n - k + 1) / k) * (p / (1 - p));
    sum += term;
  }
  return Math.min(1, sum);
}

const MIN_DRIFT_TRADES = 10;

/** "warning" when paper results this poor would be rare (under 5 %) at the backtest's win rate. */
export function driftOf(wins: number, trades: number, backtestWinRate: number): 'waiting' | 'ok' | 'warning' {
  if (trades < MIN_DRIFT_TRADES || backtestWinRate <= 0) return 'waiting';
  return chanceOfAtMost(wins, trades, backtestWinRate) < 0.05 ? 'warning' : 'ok';
}

export interface MarketState {
  /** Newest traded price and the seconds since it was overdue; null when there is none. */
  price: { value: number; late_seconds: number } | null;
  /** Null when this pair's order book is not recorded; `pct` null when the record is out of date. */
  spread: { pct: number | null } | null;
  /** Null when this pair has no recorded futures data; `price` null when the record is out of date. */
  mark: { price: number | null } | null;
  news: { safe: boolean; verdict: string } | null;
}

export interface GateInput {
  candidate: Candidate;
  limits: RiskLimits;
  halt: { halted: boolean; reason: string | null };
  strategy: { paused: boolean; reason: string | null };
  account: AccountState;
  open: OpenTrade[];
  market: MarketState;
}

const pct = (x: number, digits = 1): string => `${x.toFixed(digits)}%`;

/** Every rule a new trade must pass. All are checked, so the log shows the whole picture. */
export function decide(input: GateInput): RiskDecision {
  const { candidate, limits, account, open, market } = input;
  const checks: GateCheck[] = [];
  const check = (key: string, label: string, passed: boolean, value: string, limit: string): void => {
    checks.push({ key, label, passed, value, limit });
  };

  const tradable = isTradablePair(candidate.pair);
  check('universe', 'Crypto pair', tradable,
    tradable ? candidate.pair : `${candidate.pair} is not traded`, 'a crypto pair of the system');
  check('kill_switch', 'Kill switch', !input.halt.halted, input.halt.halted ? input.halt.reason ?? 'on' : 'off', 'off');
  check('strategy', 'Strategy', !input.strategy.paused, input.strategy.paused ? input.strategy.reason ?? 'paused' : 'running', 'running');

  const loss = (x: number): number => Math.max(0, -x);
  check('daily_loss', 'Loss today', loss(account.daily_pct) < limits.max_daily_loss_pct,
    pct(loss(account.daily_pct)), `below ${pct(limits.max_daily_loss_pct)}`);
  check('weekly_loss', 'Loss this week', loss(account.weekly_pct) < limits.max_weekly_loss_pct,
    pct(loss(account.weekly_pct)), `below ${pct(limits.max_weekly_loss_pct)}`);
  check('drawdown', 'Drawdown', account.drawdown_pct < limits.max_drawdown_pct,
    pct(account.drawdown_pct), `below ${pct(limits.max_drawdown_pct)}`);

  check('duplicate', `Other open trade on ${candidate.pair}`, !open.some((t) => t.pair === candidate.pair),
    open.some((t) => t.pair === candidate.pair) ? 'yes' : 'none', 'none');
  check('open_positions', 'Open trades', open.length < limits.max_open_positions,
    String(open.length), `below ${limits.max_open_positions}`);
  const same = open.filter((t) => t.asset_class === candidate.asset_class && t.direction === candidate.direction).length;
  check('same_direction', `Open ${candidate.asset_class} ${candidate.direction}s`, same < limits.max_same_direction,
    String(same), `below ${limits.max_same_direction}`);
  const exposure = open.reduce((sum, t) => sum + t.exposure, 0)
    + exposureOf(candidate.entry_price, candidate.sl_price, limits.risk_per_trade_pct);
  check('exposure', 'Total position size', exposure <= limits.max_exposure,
    `${exposure.toFixed(2)}x`, `at most ${limits.max_exposure}x`);

  const price = market.price;
  check('price_age', 'Price is current', price !== null && price.late_seconds <= limits.max_price_age_seconds,
    price ? `${Math.max(0, Math.round(price.late_seconds))}s late` : 'no recent price', `at most ${limits.max_price_age_seconds}s late`);
  const drift = price
    ? Math.abs(price.value - candidate.entry_price) / Math.abs(candidate.entry_price - candidate.sl_price)
    : Infinity;
  check('entry_drift', 'Price moved from the entry', drift <= limits.max_entry_drift_r,
    price ? `${drift.toFixed(2)}R` : 'not known', `at most ${limits.max_entry_drift_r}R`);
  const spread = market.spread;
  check('spread', 'Spread', spread === null || (spread.pct !== null && spread.pct <= limits.max_spread_pct),
    spread === null ? 'not recorded for this pair' : spread.pct === null ? 'order book is out of date' : pct(spread.pct, 4),
    `at most ${limits.max_spread_pct}%`);
  const mark = market.mark;
  const gap = mark?.price && price ? (Math.abs(price.value - mark.price) / mark.price) * 100 : null;
  // Without a recent price the price check already blocks; this one does not count it twice.
  check('mark_gap', 'Price against futures mark',
    mark === null || price === null || (gap !== null && gap <= limits.max_mark_gap_pct),
    mark === null ? 'not recorded for this pair' : mark.price === null ? 'futures feed is out of date'
      : gap === null ? 'no recent price' : pct(gap, 2),
    `at most ${limits.max_mark_gap_pct}%`);
  check('news', 'News', !limits.news_blackout || market.news === null || market.news.safe,
    market.news === null ? 'not known' : market.news.safe ? 'no high-impact event' : market.news.verdict,
    limits.news_blackout ? 'no high-impact event' : 'not enforced');

  return { allowed: checks.every((c) => c.passed), checks };
}

/** Why trading must halt until someone looks at it, or null. */
export function haltReason(account: AccountState, limits: RiskLimits): string | null {
  if (account.drawdown_pct >= limits.max_drawdown_pct) {
    return `Drawdown ${pct(account.drawdown_pct)} reached the limit of ${pct(limits.max_drawdown_pct)}`;
  }
  if (-account.weekly_pct >= limits.max_weekly_loss_pct) {
    return `Loss this week ${pct(-account.weekly_pct)} reached the limit of ${pct(limits.max_weekly_loss_pct)}`;
  }
  return null;
}
