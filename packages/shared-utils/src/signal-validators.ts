import { SignalStatus, StrategyStatus } from '@quant-os/shared-types';
import { addMinutes, isAfter, parseISO, isValid } from 'date-fns';

/**
 * The allowed state transitions for the Signal state machine.
 */
export const VALID_TRANSITIONS: Record<SignalStatus, SignalStatus[]> = {
  [SignalStatus.Generated]: [SignalStatus.AIAnalyzed, SignalStatus.Expired],
  [SignalStatus.AIAnalyzed]: [SignalStatus.PendingReview, SignalStatus.Expired],
  [SignalStatus.PendingReview]: [
    SignalStatus.Approved,
    SignalStatus.Rejected,
    SignalStatus.NotTakenMissed,
    SignalStatus.NotTakenSkipped,
    SignalStatus.Expired,
  ],
  [SignalStatus.Approved]: [SignalStatus.Executed, SignalStatus.Rejected],
  [SignalStatus.Executed]: [
    SignalStatus.ClosedWin,
    SignalStatus.ClosedLoss,
    SignalStatus.ClosedEarlyExit,
    SignalStatus.ClosedBreakeven,
  ],
  [SignalStatus.NotTakenMissed]: [],
  [SignalStatus.NotTakenSkipped]: [],
  [SignalStatus.Rejected]: [],
  [SignalStatus.ClosedWin]: [],
  [SignalStatus.ClosedLoss]: [],
  [SignalStatus.ClosedEarlyExit]: [],
  [SignalStatus.ClosedBreakeven]: [],
  [SignalStatus.Expired]: [],
};

/**
 * The allowed state transitions for the Strategy state machine.
 */
export const VALID_STRATEGY_TRANSITIONS: Record<StrategyStatus, StrategyStatus[]> = {
  [StrategyStatus.Draft]: [StrategyStatus.HistoricalPassed, StrategyStatus.Retired],
  [StrategyStatus.HistoricalPassed]: [StrategyStatus.ForwardTesting, StrategyStatus.Draft, StrategyStatus.Retired],
  [StrategyStatus.ForwardTesting]: [StrategyStatus.LiveApproved, StrategyStatus.UnderReview, StrategyStatus.Retired],
  [StrategyStatus.LiveApproved]: [StrategyStatus.Active, StrategyStatus.Retired],
  [StrategyStatus.Active]: [StrategyStatus.Degrading, StrategyStatus.UnderReview, StrategyStatus.Retired],
  [StrategyStatus.Degrading]: [StrategyStatus.Active, StrategyStatus.UnderReview, StrategyStatus.Retired],
  [StrategyStatus.UnderReview]: [StrategyStatus.Active, StrategyStatus.ForwardTesting, StrategyStatus.Draft, StrategyStatus.Retired],
  [StrategyStatus.Retired]: [],
};

/**
 * What must be proven before a strategy may enter a status: a passing backtest
 * of its current rules, and enough good paper trades. The API enforces this.
 */
export const PROMOTION_GATES: Partial<Record<StrategyStatus, ReadonlyArray<'backtest' | 'paper'>>> = {
  [StrategyStatus.HistoricalPassed]: ['backtest'],
  [StrategyStatus.ForwardTesting]: ['backtest'],
  [StrategyStatus.LiveApproved]: ['backtest', 'paper'],
  [StrategyStatus.Active]: ['backtest', 'paper'],
};

/**
 * Evaluates whether a signal can transition from its current status to a proposed next status.
 *
 * @param current - The current status of the signal.
 * @param next - The next status we wish to transition to.
 * @returns True if the transition is allowed by the state machine, false otherwise.
 */
export function canTransitionTo(current: SignalStatus, next: SignalStatus): boolean;
/**
 * Evaluates whether a strategy can transition from its current status to a proposed next status.
 *
 * @param current - The current status of the strategy.
 * @param next - The next status we wish to transition to.
 * @returns True if the transition is allowed by the state machine, false otherwise.
 */
export function canTransitionTo(current: StrategyStatus, next: StrategyStatus): boolean;
export function canTransitionTo(current: SignalStatus | StrategyStatus, next: SignalStatus | StrategyStatus): boolean {
  if (Object.values(SignalStatus).includes(current as SignalStatus)) {
    const allowed = VALID_TRANSITIONS[current as SignalStatus];
    if (!allowed) {
      throw new Error(`Invalid current status: ${current}`);
    }
    return allowed.includes(next as SignalStatus);
  }
  if (Object.values(StrategyStatus).includes(current as StrategyStatus)) {
    const allowed = VALID_STRATEGY_TRANSITIONS[current as StrategyStatus];
    if (!allowed) {
      throw new Error(`Invalid current status: ${current}`);
    }
    return allowed.includes(next as StrategyStatus);
  }
  return false;
}

/**
 * Checks if a given SignalStatus is terminal (no further transitions are allowed).
 *
 * @param status - The status to evaluate.
 * @returns True if the status is terminal, false otherwise.
 */
export function isTerminalStatus(status: SignalStatus): boolean {
  const allowed = VALID_TRANSITIONS[status];
  if (!allowed) {
    throw new Error(`Invalid status: ${status}`);
  }
  return allowed.length === 0;
}

/**
 * Checks if a signal has expired based on its triggered time and expiration duration.
 *
 * @param triggeredAt - The ISO string representing when the signal was triggered.
 * @param expiryMinutes - The number of minutes until the signal expires.
 * @param now - Optional Date override representing the current time (defaults to system time).
 * @returns True if the signal is expired, false otherwise.
 * @throws {Error} If triggeredAt is not a valid date string or if expiryMinutes is negative.
 */
export function isSignalExpired(triggeredAt: string, expiryMinutes: number, now?: Date): boolean {
  if (expiryMinutes < 0) {
    throw new Error('Expiry minutes cannot be negative.');
  }

  // Handle case where triggeredAt is empty
  if (!triggeredAt) {
    throw new Error('Triggered at timestamp cannot be empty.');
  }

  const triggerDate = parseISO(triggeredAt);
  if (!isValid(triggerDate)) {
    throw new Error(`Invalid triggeredAt timestamp: ${triggeredAt}`);
  }

  const expiryDate = addMinutes(triggerDate, expiryMinutes);
  const currentDate = now ?? new Date();

  return isAfter(currentDate, expiryDate);
}
