import pino, { Logger } from 'pino';

import { config } from '../config';

export interface LogLine {
  timestamp: string;
  level: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';
  message: string;
  context?: Record<string, unknown>;
}

const MAX_BUFFER = 200;

const ringBuffer: LogLine[] = [];

function pushLog(line: LogLine): void {
  ringBuffer.push(line);
  if (ringBuffer.length > MAX_BUFFER) {
    ringBuffer.splice(0, ringBuffer.length - MAX_BUFFER);
  }
}

const LEVEL_BY_NUM: Record<number, LogLine['level']> = {
  10: 'trace',
  20: 'debug',
  30: 'info',
  40: 'warn',
  50: 'error',
  60: 'fatal',
};

/**
 * Minimal Writable that captures every JSON-encoded pino log line into a
 * ring buffer. Used by `pino.multistream` so logs are both pretty-printed
 * (in dev) and retained for the /api/system/logs endpoint.
 */
const captureStream = {
  write(chunk: string | Buffer): void {
    try {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      const parsed = JSON.parse(text) as {
        time?: string | number;
        level?: number;
        msg?: string;
        [key: string]: unknown;
      };
      const level = typeof parsed.level === 'number'
        ? LEVEL_BY_NUM[parsed.level] ?? 'info'
        : 'info';
      const knownKeys = new Set(['time', 'level', 'msg', 'pid', 'hostname']);
      const contextEntries = Object.fromEntries(
        Object.entries(parsed).filter(([k]) => !knownKeys.has(k)),
      );
      let isoTimestamp: string;
      if (typeof parsed.time === 'string') {
        isoTimestamp = parsed.time;
      } else if (typeof parsed.time === 'number') {
        isoTimestamp = new Date(parsed.time).toISOString();
      } else {
        isoTimestamp = new Date().toISOString();
      }
      pushLog({
        timestamp: isoTimestamp,
        level,
        message: parsed.msg ?? '',
        ...(Object.keys(contextEntries).length > 0 ? { context: contextEntries } : {}),
      });
    } catch {
      // Ignore unparseable lines (e.g. raw stderr during shutdown)
    }
  },
};

const isDevelopment = config.NODE_ENV === 'development';

function buildLogger(): Logger {
  if (isDevelopment) {
    // Dev: pretty-print to stdout AND tee into our in-memory buffer
    const prettyTransport = pino.transport({
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'SYS:yyyy-mm-dd HH:MM:ss.l',
        ignore: 'pid,hostname',
      },
    });
    return pino(
      {
        level: config.LOG_LEVEL,
      },
      pino.multistream([
        { stream: prettyTransport },
        { stream: captureStream },
      ]),
    );
  }

  // Prod (or no-pretty): send raw JSON to stdout AND into the buffer
  return pino(
    { level: config.LOG_LEVEL },
    pino.multistream([
      { stream: process.stdout },
      { stream: captureStream },
    ]),
  );
}

export const logger: Logger = buildLogger();

export function createLogger(context: string): Logger {
  return logger.child({ context });
}

export function getLogBuffer(): readonly LogLine[] {
  return ringBuffer;
}

export default logger;
