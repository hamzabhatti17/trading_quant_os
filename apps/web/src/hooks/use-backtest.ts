'use client';

import { useEffect, useState } from 'react';

import { ApiError, apiRequest, post } from '@/lib/api';

import type {
  BacktestJobStatus,
  BacktestReport,
  BacktestRunRequest,
  BacktestStartResponse,
  BacktestTrade,
} from '@/components/backtesting/backtest.types';

export interface UseBacktestJobResult {
  status: BacktestJobStatus['status'] | null;
  percent: number;
  message: string;
  report: BacktestReport | null;
  trades: BacktestTrade[];
  error: string | null;
  isLoading: boolean;
}

const POLL_INTERVAL_MS = 2_000;
const MAX_POLL_DURATION_MS = 30 * 60 * 1000;
/** The job runs on the server, so a dropped request says nothing about it: ask again. */
const MAX_MISSED_POLLS = 15;

const TERMINAL_STATUSES: ReadonlySet<BacktestJobStatus['status']> = new Set([
  'complete',
  'failed',
]);

/**
 * Watches a single backtest job. Polls /api/backtest/status/:jobId every
 * 2s and resolves `report` + `trades` once the engine marks it complete.
 * Pass `null` to disable polling.
 */
export function useBacktestJob(jobId: string | null): UseBacktestJobResult {
  const [status, setStatus] = useState<BacktestJobStatus['status'] | null>(null);
  const [percent, setPercent] = useState<number>(0);
  const [message, setMessage] = useState<string>('');
  const [report, setReport] = useState<BacktestReport | null>(null);
  const [trades, setTrades] = useState<BacktestTrade[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  useEffect(() => {
    if (!jobId) {
      setStatus(null);
      setPercent(0);
      setMessage('');
      setReport(null);
      setTrades([]);
      setError(null);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const startedAt = Date.now();
    let missed = 0;

    const fetchOnce = async () => {
      if (cancelled) return;
      setIsLoading(true);
      try {
        const s = await apiRequest<BacktestJobStatus>(
          `/backtest/status/${encodeURIComponent(jobId)}`
        );
        if (cancelled) return;

        const nextStatus = s.status;
        setStatus(nextStatus);
        setPercent(typeof s.percent === 'number' ? s.percent : 0);
        setMessage(s.message ?? '');

        if (nextStatus === 'complete') {
          const [r, t] = await Promise.all([
            apiRequest<BacktestReport>(`/backtest/report/${encodeURIComponent(jobId)}`),
            apiRequest<BacktestTrade[]>(`/backtest/trades/${encodeURIComponent(jobId)}`),
          ]);
          if (cancelled) return;
          setReport(r);
          setTrades(Array.isArray(t) ? t : []);
          return;
        }

        if (nextStatus === 'failed') {
          setError(s.error ?? s.message ?? 'Backtest failed');
          return;
        }

        if (Date.now() - startedAt > MAX_POLL_DURATION_MS) {
          setError('Backtest exceeded maximum polling window (30 min)');
          setStatus('failed');
          return;
        }

        if (TERMINAL_STATUSES.has(nextStatus)) {
          return;
        }

        missed = 0;
        timer = setTimeout(fetchOnce, POLL_INTERVAL_MS);
      } catch (e: unknown) {
        if (cancelled) return;
        const temporary = e instanceof ApiError && (e.statusCode === 0 || e.statusCode >= 500);
        if (temporary && ++missed <= MAX_MISSED_POLLS) {
          timer = setTimeout(fetchOnce, POLL_INTERVAL_MS);
          return;
        }
        setError(e instanceof Error ? e.message : 'Failed to fetch backtest status');
        setStatus('failed');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    void fetchOnce();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [jobId]);

  return { status, percent, message, report, trades, error, isLoading };
}

/**
 * Imperative helper to start a new backtest job via the API proxy.
 * Returns the parsed `{ job_id, status }` envelope from the engine.
 */
export async function startBacktest(req: BacktestRunRequest): Promise<BacktestStartResponse> {
  return post<BacktestStartResponse>('/backtest/run', req);
}
