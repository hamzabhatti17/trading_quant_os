import type { PortfolioOverview } from '@quant-os/shared-types';
import { asc, desc, eq } from 'drizzle-orm';

import { db } from '../../db/client';
import { portfolioDays, riskState } from '../../db/schema';
import { logger } from '../../utils/logger';

import { CAPITAL, curveOf, DAYS_NEEDED, judge, nextRun } from './portfolio-math';

const STRATEGY = 'both';
const PRICES = 'https://fapi.binance.com/fapi/v1/ticker/price';
const PRICE_TTL_MS = 10_000;

let cache: { at: number; prices: Promise<Map<string, number> | null> } | null = null;

/** Prices of all futures, or null when Binance does not answer. */
function currentPrices(): Promise<Map<string, number> | null> {
  if (!cache || Date.now() - cache.at > PRICE_TTL_MS) {
    const prices = fetch(PRICES, { signal: AbortSignal.timeout(5_000) })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return new Map(((await response.json()) as Array<{ symbol: string; price: string }>).map((p) => [p.symbol, Number(p.price)]));
      })
      .catch((err: unknown) => {
        logger.warn({ err }, 'Portfolio: no current prices');
        return null;
      });
    cache = { at: Date.now(), prices };
  }
  return cache.prices;
}

export async function portfolioOverview(): Promise<PortfolioOverview> {
  const [rows, [risk]] = await Promise.all([
    db.select().from(portfolioDays).where(eq(portfolioDays.strategy, STRATEGY)).orderBy(asc(portfolioDays.day)),
    db.select({ halted: riskState.halted }).from(riskState).where(eq(riskState.id, 1)),
  ]);
  const last = rows[rows.length - 1];
  const held = Object.entries(last?.positions ?? {});
  const now = held.length > 0 ? await currentPrices() : null;
  const live = now !== null && held.every(([coin]) => now.has(coin));

  const positions = held
    .map(([coin, p]) => {
      const price = live ? now.get(coin)! : p.price;
      return { coin, qty: p.qty, price, notional: p.qty * price, pnl: p.pnl + p.qty * (price - p.price) };
    })
    .sort((a, b) => Math.abs(b.notional) - Math.abs(a.notional));
  const equity = (last?.equity ?? CAPITAL) + positions.reduce((sum, p) => sum + p.qty * (p.price - last!.positions[p.coin]!.price), 0);
  const curve = curveOf([...rows, ...(live ? [{ at: new Date(), equity }] : [])]);
  const deepest = Math.max(0, ...curve.map((p) => p.drawdown_pct));
  const total = (pick: (row: (typeof rows)[number]) => number): number => rows.reduce((sum, row) => sum + pick(row), 0);
  const days = rows[0] && last ? Math.round((Date.parse(last.day) - Date.parse(rows[0].day)) / 86_400_000) : 0;

  return {
    capital: CAPITAL,
    started_at: rows[0]?.at.toISOString() ?? null,
    last_run_at: last?.at.toISOString() ?? null,
    next_run_at: nextRun(last?.day ?? null, new Date()).toISOString(),
    halted: risk?.halted ?? false,
    days,
    days_needed: DAYS_NEEDED,
    live,
    equity,
    drawdown_pct: curve[curve.length - 1]?.drawdown_pct ?? 0,
    exposure: positions.reduce((sum, p) => sum + Math.abs(p.notional), 0) / equity,
    price_pnl: total((r) => r.price_pnl) + equity - (last?.equity ?? CAPITAL),
    funding_pnl: total((r) => r.funding_pnl),
    costs: total((r) => r.costs),
    positions,
    trades: last?.trades ?? [],
    curve,
    checks: judge(rows, deepest),
  };
}

/** What is wrong with the daily run, or null. It starts at 01:00 UTC and is tried again every 10 minutes. */
export async function portfolioProblem(now = new Date()): Promise<string | null> {
  const [last] = await db
    .select({ day: portfolioDays.day })
    .from(portfolioDays)
    .where(eq(portfolioDays.strategy, STRATEGY))
    .orderBy(desc(portfolioDays.day))
    .limit(1);
  const late = last && now.getUTCHours() >= 2 && last.day < now.toISOString().slice(0, 10);
  return late ? `has not traded today, last run ${last.day}` : null;
}
