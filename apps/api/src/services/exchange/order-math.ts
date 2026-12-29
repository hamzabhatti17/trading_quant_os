import type { SymbolRules } from './binance-testnet';

/** Sizes, prices and ids of an order: no database, no network. */

export interface Plan { qty: string; limit: string; stop: string; target: string; leverage: number }

const MAX_LEVERAGE = 5;

const digits = (unit: number): number => Math.max(0, Math.round(-Math.log10(unit)));
/** Multiple of `unit`; the small nudge keeps 0.3 / 0.1 from becoming 2. */
export function toUnit(value: number, unit: number, round: 'floor' | 'ceil' | 'round'): string {
  const n = value / unit;
  const nudge = round === 'floor' ? 1e-9 : round === 'ceil' ? -1e-9 : 0;
  return (Math[round](n + nudge) * unit).toFixed(digits(unit));
}

/** The same signal always gives the same id, so the exchange refuses a second order for it. */
export const orderId = (signalId: string, leg: 'e' | 's' | 't' | `c${number}`): string => `q${signalId.replace(/-/g, '')}${leg}`;

/**
 * Returns the order, or the reason there is none. Quantity is worked out from the
 * worst price the order may fill at, so a loss at the stop never exceeds the plan.
 */
export function planEntry(input: {
  direction: 'long' | 'short';
  entry: number;
  stop: number;
  target: number;
  mark: number;
  /** Money lost when the stop is hit. */
  risk: number;
  maxDriftR: number;
  available: number;
  rules: SymbolRules;
}): Plan | string {
  const { direction, entry, stop, target, mark, risk, rules } = input;
  const side = direction === 'long' ? 1 : -1;
  const distance = (entry - stop) * side;
  if (!(distance > 0)) return 'The stop is on the wrong side of the entry';
  if ((mark - stop) * side <= 0) return `Price ${mark} is already past the stop`;
  if ((target - mark) * side <= 0) return `Price ${mark} is already past the target`;

  const limit = toUnit(entry + side * distance * input.maxDriftR, rules.tick, side > 0 ? 'floor' : 'ceil');
  if ((mark - Number(limit)) * side > 0) return `Price ${mark} has moved too far from the entry ${entry}`;

  const worst = Math.abs(Number(limit) - stop);
  const qty = toUnit(Math.min(risk / worst, rules.maxQty), rules.step, 'floor');
  const notional = Number(qty) * Number(limit);
  if (Number(qty) < rules.minQty || notional < rules.minNotional) {
    return `Size ${qty} is below the exchange's minimum (${rules.minNotional} USDT)`;
  }

  // The position would be liquidated after a move of about 1/leverage: keep that at twice the stop distance.
  const leverage = Math.max(1, Math.min(MAX_LEVERAGE, Math.floor(Number(limit) / worst / 2)));
  const margin = notional / leverage;
  if (margin * 1.05 > input.available) {
    return `Needs ${margin.toFixed(0)} USDT margin, ${input.available.toFixed(0)} available`;
  }
  return { qty, limit, stop: toUnit(stop, rules.tick, 'round'), target: toUnit(target, rules.tick, 'round'), leverage };
}
