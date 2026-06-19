/**
 * Default signal expiration time in minutes.
 */
export const DEFAULT_EXPIRY_MINUTES = 240 as const;

/**
 * Minimum planned Risk-to-Reward ratio required to generate a signal.
 */
export const MIN_RR_TO_GENERATE = 2.0 as const;

/**
 * Preferred planned Risk-to-Reward ratio target.
 */
export const PREFERRED_RR = 3.0 as const;

/**
 * Ideal planned Risk-to-Reward ratio target.
 */
export const IDEAL_RR = 4.0 as const;

/**
 * Minimum number of trades required for a valid backtest.
 */
export const MIN_BACKTEST_TRADES = 100 as const;

/**
 * Minimum number of days required for forward testing.
 */
export const MIN_FORWARD_TEST_DAYS = 30 as const;

/**
 * Minimum acceptable win rate for strategy validation (45%).
 */
export const MIN_WIN_RATE = 0.45 as const;

/**
 * Minimum acceptable profit factor for strategy validation.
 */
export const MIN_PROFIT_FACTOR = 1.4 as const;

/**
 * Maximum acceptable drawdown percentage (20%).
 */
export const MAX_DRAWDOWN_PCT = 0.20 as const;

/**
 * Weight distribution used for calculating strategy health scores.
 * All weights sum to 1.0 (100%).
 */
export const HEALTH_WEIGHTS = {
  winRate: 0.30,
  profitFactor: 0.25,
  maxDrawdown: 0.20,
  deviation: 0.15,
  aiScore: 0.10,
} as const;
