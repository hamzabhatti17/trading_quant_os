import { format as formatDateFns, parseISO, isValid } from 'date-fns';

/**
 * Formats a Profit and Loss (PnL) number into a standard signed currency format.
 *
 * @param pnl - The profit and loss amount.
 * @param currency - The currency symbol to prepend (defaults to '$').
 * @returns The formatted PnL string (e.g. "+$234.50" or "-$45.00").
 */
export function formatPnL(pnl: number, currency: string = '$'): string {
  const sign = pnl >= 0 ? '+' : '-';
  const absValue = Math.abs(pnl).toFixed(2);
  return `${sign}${currency}${absValue}`;
}

/**
 * Formats a fractional value into a standard percentage string.
 *
 * @param value - The percentage value as a fraction (e.g. 0.673 for 67.3%).
 * @param decimals - The number of decimal places (defaults to 1).
 * @returns The formatted percentage string (e.g. "67.3%").
 */
export function formatPercent(value: number, decimals: number = 1): string {
  const pct = value * 100;
  return `${pct.toFixed(decimals)}%`;
}

/**
 * Formats a timestamp (string or Date object) into a specified date format.
 *
 * @param ts - The timestamp string (ISO format) or Date object.
 * @param formatType - The format style to return ('date' | 'datetime' | 'time', defaults to 'datetime').
 * @returns The formatted timestamp string.
 * @throws {Error} If the timestamp is invalid or cannot be parsed.
 */
export function formatTimestamp(
  ts: string | Date,
  formatType: 'date' | 'datetime' | 'time' = 'datetime'
): string {
  let date: Date;

  if (typeof ts === 'string') {
    // Handle empty or invalid string directly
    if (!ts.trim()) {
      throw new Error('Timestamp string cannot be empty.');
    }
    date = parseISO(ts);
  } else {
    date = ts;
  }

  if (!isValid(date)) {
    throw new Error(`Invalid timestamp: ${ts}`);
  }

  switch (formatType) {
    case 'date':
      return formatDateFns(date, 'yyyy-MM-dd');
    case 'time':
      return formatDateFns(date, 'HH:mm:ss');
    case 'datetime':
    default:
      return formatDateFns(date, 'yyyy-MM-dd HH:mm:ss');
  }
}

/**
 * Truncates text to a specified maximum length and appends an ellipsis.
 *
 * @param text - The input string to truncate.
 * @param maxLength - The maximum length before truncation.
 * @returns The truncated string with an ellipsis if it exceeds the maximum length.
 */
export function truncateText(text: string, maxLength: number): string {
  if (maxLength < 0) {
    throw new Error('Maximum length cannot be negative.');
  }
  if (text.length <= maxLength) {
    return text;
  }
  return text.substring(0, maxLength) + '...';
}
