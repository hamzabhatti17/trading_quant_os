import type { EquityPoint, PortfolioCheck } from '@quant-os/shared-types';

/** apps/quant/portfolio: starting capital and the backtest of "Both" (docs/QUANT_PORTFOLIO.md). */
export const CAPITAL = 10_000;
export const BACKTEST = { yearly_return: 0.144, yearly_volatility: 0.108, cost_per_side: 0.001 };
export const DAYS_NEEDED = 30;
const MAX_DRAWDOWN_PCT = 20;
const MAX_MISSED_DAYS = 2;
const DAY_MS = 86_400_000;

export interface Run { day: string; at: Date; equity: number; costs: number; turnover: number }

export function curveOf(points: Array<{ at: Date; equity: number }>): EquityPoint[] {
  let peak = CAPITAL;
  return points.map(({ at, equity }) => {
    peak = Math.max(peak, equity);
    return { at: at.toISOString(), equity, drawdown_pct: (1 - equity / peak) * 100 };
  });
}

/** The daily run starts at 01:00 UTC. */
export function nextRun(lastDay: string | null, now: Date): Date {
  const today = now.toISOString().slice(0, 10);
  const at = Date.parse(`${today}T01:00:00Z`);
  return new Date(lastDay === today ? at + DAY_MS : Math.max(at, now.getTime()));
}

/** Whether paper trading agrees with the backtest: the conditions of docs/QUANT_PORTFOLIO.md. */
export function judge(runs: Run[], drawdownPct: number): PortfolioCheck[] {
  const first = runs[0];
  const last = runs[runs.length - 1];
  const days = first && last ? Math.round((Date.parse(last.day) - Date.parse(first.day)) / DAY_MS) : 0;
  const over = days >= DAYS_NEEDED;
  const state = (good: boolean, final = false): PortfolioCheck['state'] => (!good && (over || final) ? 'failed' : over ? 'ok' : 'waiting');

  const made = last ? last.equity / CAPITAL - 1 : 0;
  const lowest = (BACKTEST.yearly_return * days) / 365 - 2 * BACKTEST.yearly_volatility * Math.sqrt(days / 365);
  const turnover = runs.reduce((sum, r) => sum + r.turnover, 0);
  const cost = turnover > 0 ? runs.reduce((sum, r) => sum + r.costs, 0) / turnover : 0;
  const missed = Math.max(0, days + 1 - runs.length - (first ? 0 : 1));
  const pct = (n: number, digits = 1): string => `${(n * 100).toFixed(digits).replace(/^-(?=[0.]+$)/, '').replace('-', '−')}%`;

  return [
    { label: 'Days traded', value: String(days), needs: `at least ${DAYS_NEEDED}`, state: over ? 'ok' : 'waiting' },
    { label: 'Return', value: pct(made), needs: `at least ${pct(lowest)}, the low end of the backtest`, state: state(made >= lowest) },
    { label: 'Cost per trade', value: pct(cost, 3), needs: `at most ${pct(BACKTEST.cost_per_side, 2)}, as in the backtest`, state: state(cost <= BACKTEST.cost_per_side) },
    { label: 'Largest drawdown', value: `${drawdownPct.toFixed(1)}%`, needs: `at most ${MAX_DRAWDOWN_PCT}%`, state: state(drawdownPct <= MAX_DRAWDOWN_PCT, true) },
    { label: 'Missed days', value: String(missed), needs: `at most ${MAX_MISSED_DAYS}`, state: state(missed <= MAX_MISSED_DAYS) },
  ];
}
