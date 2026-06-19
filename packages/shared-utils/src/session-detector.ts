import { Session } from '@quant-os/shared-types';

/**
 * Gets the active market session for a given UTC date.
 * If multiple sessions overlap, the 'overlap' session is returned.
 *
 * Partition of the day:
 * - 00:00 - 08:00 UTC: Asian Session
 * - 08:00 - 13:00 UTC: London Session
 * - 13:00 - 17:00 UTC: London-NY Overlap Session
 * - 17:00 - 22:00 UTC: New York Session
 * - 22:00 - 24:00 UTC: Market Off-Hours
 *
 * @param utcDate - The date to check.
 * @returns The resolved Session enum value.
 */
export function getMarketSession(utcDate: Date): Session {
  const hours = utcDate.getUTCHours();
  const minutes = utcDate.getUTCMinutes();
  const timeInMinutes = hours * 60 + minutes;

  // 13:00 - 17:00 UTC
  if (timeInMinutes >= 780 && timeInMinutes < 1020) {
    return Session.overlap;
  }
  // 17:00 - 22:00 UTC
  if (timeInMinutes >= 1020 && timeInMinutes < 1320) {
    return Session.new_york;
  }
  // 08:00 - 13:00 UTC
  if (timeInMinutes >= 480 && timeInMinutes < 780) {
    return Session.london;
  }
  // 00:00 - 08:00 UTC
  if (timeInMinutes >= 0 && timeInMinutes < 480) {
    return Session.asian;
  }
  // 22:00 - 24:00 UTC (Market Off-Hours)
  return Session.off;
}

/**
 * Checks if a specific market session is active at a given UTC date.
 *
 * Session Ranges:
 * - Asian: 00:00 - 09:00 UTC (0 to 540 minutes)
 * - London: 08:00 - 17:00 UTC (480 to 1020 minutes)
 * - New York: 13:00 - 22:00 UTC (780 to 1320 minutes)
 * - Overlap: 13:00 - 17:00 UTC (780 to 1020 minutes)
 * - Off: 22:00 - 24:00 UTC (1320 to 1440 minutes)
 *
 * @param session - The session to check.
 * @param utcDate - The date to check against.
 * @returns True if the session is active, false otherwise.
 */
export function isSessionActive(session: Session, utcDate: Date): boolean {
  const hours = utcDate.getUTCHours();
  const minutes = utcDate.getUTCMinutes();
  const timeInMinutes = hours * 60 + minutes;

  switch (session) {
    case Session.asian:
      return timeInMinutes >= 0 && timeInMinutes < 540;
    case Session.london:
      return timeInMinutes >= 480 && timeInMinutes < 1020;
    case Session.new_york:
      return timeInMinutes >= 780 && timeInMinutes < 1320;
    case Session.overlap:
      return timeInMinutes >= 780 && timeInMinutes < 1020;
    case Session.off:
      return timeInMinutes >= 1320 && timeInMinutes < 1440;
    default:
      throw new Error(`Unknown session type: ${session}`);
  }
}

/**
 * Returns a human-friendly label for a given market session.
 *
 * @param session - The Session value.
 * @returns The formatted string label.
 */
export function getSessionLabel(session: Session): string {
  switch (session) {
    case Session.london:
      return 'London Session';
    case Session.new_york:
      return 'New York Session';
    case Session.asian:
      return 'Asian Session';
    case Session.overlap:
      return 'London-NY Overlap';
    case Session.off:
      return 'Market Off-Hours';
    default:
      throw new Error(`Unknown session type: ${session}`);
  }
}

/**
 * Calculates the number of minutes until the next start of a specific session.
 * Returns 0 if the session is currently active.
 *
 * Session Start Times (UTC minutes from midnight):
 * - Asian: 00:00 (0)
 * - London: 08:00 (480)
 * - New York: 13:00 (780)
 * - Overlap: 13:00 (780)
 * - Off: 22:00 (1320)
 *
 * @param session - The market session to check.
 * @param utcDate - The current date/time.
 * @returns The minutes until the session starts.
 */
export function minutesUntilSession(session: Session, utcDate: Date): number {
  if (isSessionActive(session, utcDate)) {
    return 0;
  }

  const hours = utcDate.getUTCHours();
  const minutes = utcDate.getUTCMinutes();
  const currentMinutes = hours * 60 + minutes;

  let startMinutes: number;

  switch (session) {
    case Session.asian:
      startMinutes = 0;
      break;
    case Session.london:
      startMinutes = 480;
      break;
    case Session.new_york:
    case Session.overlap:
      startMinutes = 780;
      break;
    case Session.off:
      startMinutes = 1320;
      break;
    default:
      throw new Error(`Unknown session type: ${session}`);
  }

  if (currentMinutes < startMinutes) {
    return startMinutes - currentMinutes;
  } else {
    // Session starts tomorrow
    return (1440 - currentMinutes) + startMinutes;
  }
}
