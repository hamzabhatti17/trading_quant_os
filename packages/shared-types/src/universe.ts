/**
 * The only pairs Quant OS may trade: every crypto pair of the system, nothing else.
 * Forex, gold and stocks keep their data and charts, but get no strategy, signal or order.
 *
 * Kept equal to the crypto pairs of apps/quant/config/pairs.py; a quant test checks that.
 */
export const CRYPTO_PAIRS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'ADAUSDT',
  'DOGEUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'DOTUSDT',
  'PAXGUSDT',
] as const;

export type CryptoPair = (typeof CRYPTO_PAIRS)[number];

export function isTradablePair(pair: string): pair is CryptoPair {
  return (CRYPTO_PAIRS as readonly string[]).includes(pair);
}
