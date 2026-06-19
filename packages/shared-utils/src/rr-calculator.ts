/**
 * Calculates the planned Risk-to-Reward (RR) ratio for a trade.
 *
 * @param entry - The entry price of the trade.
 * @param sl - The stop loss price of the trade.
 * @param tp - The take profit price of the trade.
 * @param direction - The direction of the trade ('long' or 'short').
 * @returns The calculated planned Risk-to-Reward ratio.
 * @throws {Error} If entry, stop loss, or take profit are invalid or break direction rules.
 */
export function calculatePlannedRR(
  entry: number,
  sl: number,
  tp: number,
  direction: 'long' | 'short'
): number {
  if (entry <= 0) {
    throw new Error('Entry price must be greater than zero.');
  }
  if (sl <= 0) {
    throw new Error('Stop loss price must be greater than zero.');
  }
  if (tp <= 0) {
    throw new Error('Take profit price must be greater than zero.');
  }
  if (sl === entry) {
    throw new Error('Stop loss cannot equal entry price.');
  }
  if (tp === entry) {
    throw new Error('Take profit cannot equal entry price.');
  }

  if (direction === 'long') {
    if (sl >= entry) {
      throw new Error('For long trades, stop loss must be below entry price.');
    }
    if (tp <= entry) {
      throw new Error('For long trades, take profit must be above entry price.');
    }
  } else {
    if (sl <= entry) {
      throw new Error('For short trades, stop loss must be above entry price.');
    }
    if (tp >= entry) {
      throw new Error('For short trades, take profit must be below entry price.');
    }
  }

  const risk = Math.abs(entry - sl);
  const reward = Math.abs(tp - entry);

  return reward / risk;
}

/**
 * Calculates the actual Risk-to-Reward (RR) ratio based on the close price.
 *
 * @param entry - The entry price of the trade.
 * @param sl - The stop loss price of the trade.
 * @param closePrice - The actual exit/close price of the trade.
 * @param direction - The direction of the trade ('long' or 'short').
 * @returns The actual Risk-to-Reward ratio.
 * @throws {Error} If entry, stop loss, or close price are invalid or if stop loss equals entry.
 */
export function calculateActualRR(
  entry: number,
  sl: number,
  closePrice: number,
  direction: 'long' | 'short'
): number {
  if (entry <= 0) {
    throw new Error('Entry price must be greater than zero.');
  }
  if (sl <= 0) {
    throw new Error('Stop loss price must be greater than zero.');
  }
  if (closePrice <= 0) {
    throw new Error('Close price must be greater than zero.');
  }
  if (sl === entry) {
    throw new Error('Stop loss cannot equal entry price.');
  }

  const risk = Math.abs(entry - sl);
  const reward = direction === 'long' ? (closePrice - entry) : (entry - closePrice);

  return reward / risk;
}

/**
 * Validates whether the Risk-to-Reward ratio is above a specified minimum threshold.
 *
 * @param rr - The Risk-to-Reward ratio to check.
 * @param minRR - The minimum threshold (defaults to 2.0).
 * @returns True if rr is greater than or equal to minRR, false otherwise.
 */
export function isAboveMinRR(rr: number, minRR: number = 2.0): boolean {
  return rr >= minRR;
}

/**
 * Categorizes a Risk-to-Reward ratio.
 *
 * @param rr - The Risk-to-Reward ratio.
 * @returns The category name ('rejected' | 'minimum' | 'preferred' | 'ideal').
 */
export function getRRCategory(rr: number): 'rejected' | 'minimum' | 'preferred' | 'ideal' {
  if (rr < 2.0) {
    return 'rejected';
  }
  if (rr < 3.0) {
    return 'minimum';
  }
  if (rr < 4.0) {
    return 'preferred';
  }
  return 'ideal';
}

/**
 * Formats a Risk-to-Reward ratio into a standard "1:X.X" string format.
 *
 * @param rr - The Risk-to-Reward ratio.
 * @returns The formatted string (e.g. "1:3.4").
 */
export function formatRR(rr: number): string {
  return `1:${rr.toFixed(1)}`;
}
