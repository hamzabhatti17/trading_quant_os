import { useQuery } from '@tanstack/react-query';
import { get } from '../lib/api';
import { ApiError } from '../lib/api';

// ─── Period type ─────────────────────────────────────────────────────────────

export type AnalyticsPeriod = '30' | '90' | '365' | 'all';

// ─── Response shapes ─────────────────────────────────────────────────────────

export interface AnalyticsOverview {
  total: number;
  wins: number;
  losses: number;
  win_rate: number;
  profit_factor: number;
  avg_planned_rr: number;
  avg_actual_rr: number;
  r_capture_rate: number;
  missed_r_total: number;
  early_exit_count: number;
  early_exit_accuracy: number;
  skip_count: number;
  skip_accuracy: number;
  avg_max_favorable_r: number;
  missed_r_per_trade: number;
}

export interface SessionStats {
  session: string;
  count: number;
  wins: number;
  losses: number;
  win_rate: number;
  avg_planned_rr: number;
  avg_actual_rr: number;
  r_capture: number;
}

export interface PairStats {
  pair: string;
  asset_class: string;
  count: number;
  wins: number;
  losses: number;
  win_rate: number;
  avg_planned_rr: number;
  avg_actual_rr: number;
  r_capture: number;
  early_exit_accuracy: number;
  skip_accuracy: number;
}

export interface MonthlyPerf {
  year: number;
  month: number;
  label: string;
  wins: number;
  losses: number;
  total: number;
  win_rate: number;
}

// ─── Hooks ───────────────────────────────────────────────────────────────────

function periodToDays(period: AnalyticsPeriod): string {
  if (period === 'all') return 'all';
  return period;
}

/**
 * Overview stats — uses the existing /signals/stats endpoint.
 * Maps the response into a flat AnalyticsOverview shape.
 */
export function useAnalyticsOverview(period: AnalyticsPeriod, strategyId?: string) {
  return useQuery<AnalyticsOverview, ApiError>({
    queryKey: ['analytics', 'overview', period, strategyId],
    queryFn: async () => {
      const params: Record<string, string> = {
        days: periodToDays(period),
        type: 'live,paper',
      };
      if (strategyId) params.strategy_id = strategyId;

      const raw = await get<{
        summary: {
          total_count: number;
          win_count: number;
          loss_count: number;
          win_rate: number;
          avg_planned_rr: number;
          avg_actual_rr: number;
          r_capture_rate?: number;
          missed_r_per_trade?: number;
          avg_max_favorable_r?: number;
          early_exit_count?: number;
          early_exit_accuracy?: number;
          skip_count?: number;
          skip_accuracy?: number;
        };
        byOutcome?: Array<{ outcome: string; total_count: number; avg_planned_rr: number; avg_actual_rr: number }>;
      }>('/signals/stats', params);

      const s = raw.summary;
      const total = s.total_count;
      const wins = s.win_count;
      const losses = s.loss_count;
      const win_rate = s.win_rate;
      const avg_planned_rr = s.avg_planned_rr;
      const avg_actual_rr = s.avg_actual_rr;

      // Profit factor: sum of winning RR / sum of losing RR (approximate from averages)
      const profit_factor = losses > 0 ? (wins * avg_actual_rr) / (losses * 1) : wins > 0 ? 999 : 0;

      // R-capture: use server-computed value if available, else derive from averages
      const r_capture_rate = s.r_capture_rate ?? (avg_planned_rr > 0 ? avg_actual_rr / avg_planned_rr : 0);

      // Missed R: use server-computed value if available, else derive
      const closed = wins + losses;
      const missed_r_total = s.missed_r_per_trade != null
        ? s.missed_r_per_trade * closed
        : closed > 0 ? Math.max(0, (avg_planned_rr - avg_actual_rr) * closed) : 0;

      return {
        total,
        wins,
        losses,
        win_rate,
        profit_factor: Math.max(0, profit_factor),
        avg_planned_rr,
        avg_actual_rr,
        r_capture_rate: Math.min(1, Math.max(0, r_capture_rate)),
        missed_r_total: Math.max(0, missed_r_total),
        // V2 behavioral metrics — now populated from server
        early_exit_count: s.early_exit_count ?? 0,
        early_exit_accuracy: s.early_exit_accuracy ?? 0,
        skip_count: s.skip_count ?? 0,
        skip_accuracy: s.skip_accuracy ?? 0,
        avg_max_favorable_r: s.avg_max_favorable_r ?? 0,
        missed_r_per_trade: s.missed_r_per_trade ?? (avg_planned_rr > avg_actual_rr ? avg_planned_rr - avg_actual_rr : 0),
      };
    },
    staleTime: 2 * 60 * 1000,
  });
}

/**
 * Session breakdown — uses /signals/stats/sessions endpoint.
 * Falls back to the existing /signals/stats bySession data if the dedicated endpoint doesn't exist.
 */
export function useAnalyticsSessions(period: AnalyticsPeriod, strategyId?: string) {
  return useQuery<SessionStats[], ApiError>({
    queryKey: ['analytics', 'sessions', period, strategyId],
    queryFn: async () => {
      const params: Record<string, string> = { days: periodToDays(period) };
      if (strategyId) params.strategy_id = strategyId;

      try {
        // Try the dedicated endpoint first
        const data = await get<SessionStats[]>('/signals/stats/sessions', params);
        return data;
      } catch {
        // Fall back to the existing /signals/stats bySession data
        const raw = await get<{
          bySession: Array<{
            session: string;
            total_count: number;
            win_rate: number;
            avg_planned_rr: number;
            avg_actual_rr: number;
          }>;
        }>('/signals/stats', params);

        return (raw.bySession || []).map((s) => ({
          session: s.session,
          count: s.total_count,
          wins: Math.round(s.total_count * s.win_rate),
          losses: Math.round(s.total_count * (1 - s.win_rate)),
          win_rate: s.win_rate,
          avg_planned_rr: s.avg_planned_rr,
          avg_actual_rr: s.avg_actual_rr,
          r_capture: s.avg_planned_rr > 0 ? s.avg_actual_rr / s.avg_planned_rr : 0,
        }));
      }
    },
    staleTime: 2 * 60 * 1000,
  });
}

/**
 * Pair performance — uses /signals/stats/pairs endpoint.
 * Falls back to the existing /signals/stats byPair data if the dedicated endpoint doesn't exist.
 */
export function useAnalyticsPairs(period: AnalyticsPeriod, strategyId?: string) {
  return useQuery<PairStats[], ApiError>({
    queryKey: ['analytics', 'pairs', period, strategyId],
    queryFn: async () => {
      const params: Record<string, string> = { days: periodToDays(period) };
      if (strategyId) params.strategy_id = strategyId;

      try {
        // Try the dedicated endpoint first
        const data = await get<PairStats[]>('/signals/stats/pairs', params);
        return data;
      } catch {
        // Fall back to the existing /signals/stats byPair data
        const raw = await get<{
          byPair: Array<{
            pair: string;
            total_count: number;
            win_rate: number;
            avg_planned_rr: number;
            avg_actual_rr: number;
          }>;
        }>('/signals/stats', params);

        return (raw.byPair || []).map((p) => ({
          pair: p.pair,
          asset_class: p.pair.includes('BTC') || p.pair.includes('ETH') ? 'crypto' : 'forex',
          count: p.total_count,
          wins: Math.round(p.total_count * p.win_rate),
          losses: Math.round(p.total_count * (1 - p.win_rate)),
          win_rate: p.win_rate,
          avg_planned_rr: p.avg_planned_rr,
          avg_actual_rr: p.avg_actual_rr,
          r_capture: p.avg_planned_rr > 0 ? p.avg_actual_rr / p.avg_planned_rr : 0,
          early_exit_accuracy: (p as { early_exit_accuracy?: number }).early_exit_accuracy ?? 0,
          skip_accuracy: (p as { skip_accuracy?: number }).skip_accuracy ?? 0,
        }));
      }
    },
    staleTime: 2 * 60 * 1000,
  });
}

/**
 * Monthly performance heatmap data — computed client-side from signals list.
 * Uses the existing /signals endpoint with date filters.
 */
export function useAnalyticsMonthly(period: AnalyticsPeriod, strategyId?: string) {
  return useQuery<MonthlyPerf[], ApiError>({
    queryKey: ['analytics', 'monthly', period, strategyId],
    queryFn: async () => {
      const params: Record<string, string> = {
        limit: '500',
        sort: 'triggered_at:asc',
      };
      if (strategyId) params.strategy_id = strategyId;
      if (period !== 'all') {
        const sinceDate = new Date();
        sinceDate.setDate(sinceDate.getDate() - parseInt(period, 10));
        params.date_from = sinceDate.toISOString().split('T')[0]!;
      }

      const raw = await get<{
        items: Array<{
          outcome: string | null;
          triggered_at: string;
        }>;
      }>('/signals', params);

      // Group by year-month
      const monthMap = new Map<string, { wins: number; losses: number; total: number }>();

      for (const signal of raw.items) {
        if (!signal.triggered_at) continue;
        const d = new Date(signal.triggered_at);
        const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
        const existing = monthMap.get(key) || { wins: 0, losses: 0, total: 0 };
        existing.total++;
        if (signal.outcome === 'win') existing.wins++;
        if (signal.outcome === 'loss') existing.losses++;
        monthMap.set(key, existing);
      }

      const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

      return Array.from(monthMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, data]) => {
          const [yearStr, monthStr] = key.split('-');
          const year = parseInt(yearStr!, 10);
          const month = parseInt(monthStr!, 10);
          return {
            year,
            month,
            label: `${MONTH_NAMES[month - 1]} ${year}`,
            wins: data.wins,
            losses: data.losses,
            total: data.total,
            win_rate: data.total > 0 ? data.wins / data.total : 0,
          };
        });
    },
    staleTime: 5 * 60 * 1000,
  });
}
