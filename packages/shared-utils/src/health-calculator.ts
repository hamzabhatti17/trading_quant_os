import { HEALTH_WEIGHTS } from './constants';

/**
 * Calculates a consolidated strategy health score between 0 and 100.
 *
 * Individual metrics are normalized to a 0-100 scale:
 * - Win Rate: Raw percentage (0.0 to 1.0 mapped to 0 to 100).
 * - Profit Factor: Scaled up to a maximum of 3.0 (which represents 100 score).
 * - Max Drawdown: Lower is better. 0% drawdown is 100 score; 50% or more is 0 score.
 * - Deviation: Lower is better. 0 deviation is 100 score; 1.0 or more is 0 score.
 * - AI Score: Used directly if on 0-100 scale, or multiplied by 100 if fractional.
 *
 * @param metrics - The strategy metrics containing:
 *   - win_rate (fractional, e.g. 0.55)
 *   - profit_factor (multiplier, e.g. 1.8)
 *   - max_drawdown (fractional, e.g. 0.12)
 *   - deviation (fractional, e.g. 0.05)
 *   - ai_score (fractional or 0-100, e.g. 85 or 0.85)
 * @returns A consolidated health score between 0 and 100, rounded to 2 decimal places.
 * @throws {Error} If any metric is negative or invalid.
 */
export function calculateHealthScore(metrics: {
  win_rate: number;
  profit_factor: number;
  max_drawdown: number;
  deviation: number;
  ai_score: number;
}): number {
  if (metrics.win_rate < 0 || metrics.win_rate > 1.0) {
    throw new Error('Win rate must be a fractional value between 0.0 and 1.0.');
  }
  if (metrics.profit_factor < 0) {
    throw new Error('Profit factor cannot be negative.');
  }
  if (metrics.max_drawdown < 0 || metrics.max_drawdown > 1.0) {
    throw new Error('Max drawdown must be a fractional value between 0.0 and 1.0.');
  }
  if (metrics.deviation < 0) {
    throw new Error('Deviation cannot be negative.');
  }
  if (metrics.ai_score < 0) {
    throw new Error('AI score cannot be negative.');
  }

  // Normalize each metric to a 0-100 scale
  const winRateScore = metrics.win_rate * 100;
  const pfScore = Math.min(100, (metrics.profit_factor / 3.0) * 100);
  const drawdownScore = Math.max(0, (1 - metrics.max_drawdown / 0.50) * 100);
  const deviationScore = Math.max(0, (1 - metrics.deviation) * 100);

  const rawAi = metrics.ai_score;
  const aiScore = rawAi <= 1.0 ? rawAi * 100 : rawAi;
  const cleanAiScore = Math.min(100, aiScore);

  // Apply weights
  const weightedScore =
    winRateScore * HEALTH_WEIGHTS.winRate +
    pfScore * HEALTH_WEIGHTS.profitFactor +
    drawdownScore * HEALTH_WEIGHTS.maxDrawdown +
    deviationScore * HEALTH_WEIGHTS.deviation +
    cleanAiScore * HEALTH_WEIGHTS.aiScore;

  return Math.min(100, Math.max(0, parseFloat(weightedScore.toFixed(2))));
}

/**
 * Evaluates whether a strategy is degrading based on its health score and win rate performance.
 * A strategy is degrading if its health score is below 50 OR if its current win rate has dropped
 * below its historical backtest win rate by more than 0.15 (15%).
 *
 * @param healthScore - The consolidated health score (0 to 100).
 * @param currentWR - The current active win rate of the strategy.
 * @param backtestWR - The historical backtest win rate of the strategy.
 * @returns True if the strategy is degrading, false otherwise.
 * @throws {Error} If health score is invalid or if win rates are negative.
 */
export function isDegrading(healthScore: number, currentWR: number, backtestWR: number): boolean {
  if (healthScore < 0 || healthScore > 100) {
    throw new Error('Health score must be between 0 and 100.');
  }
  if (currentWR < 0 || backtestWR < 0) {
    throw new Error('Win rates cannot be negative.');
  }

  // Normalize potential percentage win rates to fractional representation
  const cleanCurrentWR = currentWR > 1.0 ? currentWR / 100 : currentWR;
  const cleanBacktestWR = backtestWR > 1.0 ? backtestWR / 100 : backtestWR;

  if (cleanCurrentWR > 1.0 || cleanBacktestWR > 1.0) {
    throw new Error('Win rates must be representing fractions between 0.0 and 1.0 or percentages between 0 and 100.');
  }

  return healthScore < 50 || (cleanBacktestWR - cleanCurrentWR) > 0.15;
}
