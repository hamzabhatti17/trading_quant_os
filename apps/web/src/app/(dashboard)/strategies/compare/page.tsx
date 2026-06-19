'use client';

import React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useStrategyCompare } from '@/hooks/use-strategies';
import { StrategyStatus } from '@quant-os/shared-types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ArrowLeft, GitCompare, Activity, TrendingUp, AlertTriangle } from 'lucide-react';

// Helpers removed due to being unused

const getStatusBadgeStyles = (status: StrategyStatus) => {
  const styles: Record<StrategyStatus, string> = {
    [StrategyStatus.Draft]: 'bg-bg-elevated border-border-default text-text-secondary',
    [StrategyStatus.HistoricalPassed]: 'bg-accent-blue/10 border-accent-blue/30 text-accent-blue',
    [StrategyStatus.ForwardTesting]: 'bg-purple-500/10 border-purple-500/30 text-purple-400',
    [StrategyStatus.LiveApproved]: 'bg-accent-green/20 border-accent-green/40 text-accent-green',
    [StrategyStatus.Active]: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 font-semibold',
    [StrategyStatus.Degrading]: 'bg-accent-orange/15 border-accent-orange/30 text-accent-orange',
    [StrategyStatus.UnderReview]: 'bg-accent-yellow/15 border-accent-yellow/30 text-accent-yellow',
    [StrategyStatus.Retired]: 'bg-bg-elevated/40 border-border-default/40 text-text-secondary/60',
  };
  return styles[status] || 'bg-bg-elevated border-border-default text-text-secondary';
};

// ─── Metric rows definition ───────────────────────────────────────────────────
interface MetricRow {
  label: string;
  group: string;
  getValue: (h: Record<string, unknown> | null) => number | null;
  format: (v: number) => string;
  higherIsBetter: boolean;
}

const METRIC_ROWS: MetricRow[] = [
  { label: 'Health Score', group: 'Core', getValue: (h) => h ? Number(h.health_score) : null, format: (v) => `${Math.round(v)}%`, higherIsBetter: true },
  { label: 'Win Rate', group: 'Core', getValue: (h) => h ? Number(h.win_rate) : null, format: (v) => `${Math.round(v * 100)}%`, higherIsBetter: true },
  { label: 'Profit Factor', group: 'Core', getValue: (h) => h ? Number(h.profit_factor) : null, format: (v) => v.toFixed(2), higherIsBetter: true },
  { label: 'Max Drawdown', group: 'Core', getValue: (h) => h ? Number(h.max_drawdown) : null, format: (v) => `${Math.round(v * 100)}%`, higherIsBetter: false },
  { label: 'Avg Planned RR', group: 'R-Factor', getValue: (h) => h ? Number(h.avg_planned_rr) : null, format: (v) => `${v.toFixed(2)}R`, higherIsBetter: true },
  { label: 'Avg Actual RR', group: 'R-Factor', getValue: (h) => h ? Number(h.avg_actual_rr) : null, format: (v) => `${v.toFixed(2)}R`, higherIsBetter: true },
  { label: 'R-Capture Rate', group: 'R-Factor', getValue: (h) => h ? Number(h.r_capture_rate) : null, format: (v) => `${Math.round(v * 100)}%`, higherIsBetter: true },
  { label: 'Missed R/Trade', group: 'R-Factor', getValue: (h) => h ? Number(h.missed_r_per_trade) : null, format: (v) => `${v.toFixed(2)}R`, higherIsBetter: false },
  { label: 'Backtest WR', group: 'Comparison', getValue: (h) => h ? Number(h.backtest_wr) : null, format: (v) => `${Math.round(v * 100)}%`, higherIsBetter: true },
  { label: 'Live WR', group: 'Comparison', getValue: (h) => h ? Number(h.live_wr) : null, format: (v) => `${Math.round(v * 100)}%`, higherIsBetter: true },
  { label: 'Deviation', group: 'Comparison', getValue: (h) => h ? Number(h.deviation) : null, format: (v) => `${(v * 100).toFixed(1)}%`, higherIsBetter: false },
  { label: 'Early Exit Accuracy', group: 'Behavior', getValue: (h) => h ? Number(h.early_exit_accuracy) : null, format: (v) => `${Math.round(v * 100)}%`, higherIsBetter: true },
  { label: 'Skip Accuracy', group: 'Behavior', getValue: (h) => h ? Number(h.skip_accuracy) : null, format: (v) => `${Math.round(v * 100)}%`, higherIsBetter: true },
  { label: 'Total Signals', group: 'Behavior', getValue: (h) => h ? Number(h.total_signals) : null, format: (v) => String(Math.round(v)), higherIsBetter: true },
];

// ─── Page ─────────────────────────────────────────────────────────────────────
export default function StrategyComparePage() {
  const searchParams = useSearchParams();
  const idsParam = searchParams.get('ids') || '';
  const ids = idsParam.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3);

  const { data: strategies, isLoading, isError } = useStrategyCompare(ids);

  if (ids.length < 2) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-center min-h-[400px]">
        <GitCompare className="w-14 h-14 text-text-secondary mb-4 opacity-40" />
        <h3 className="text-xl font-bold text-text-primary">No strategies selected</h3>
        <p className="text-sm text-text-secondary max-w-sm mt-1 mb-6">
          Select 2–3 strategies from the strategy list to compare them side by side.
        </p>
        <Link href="/strategies">
          <Button className="bg-accent-blue text-bg-base font-semibold">Go to Strategies</Button>
        </Link>
      </div>
    );
  }

  const cols = strategies || [];

  // For each metric row, find the best value index
  const getBestIdx = (row: MetricRow): number => {
    const vals = cols.map((s) => row.getValue(s.health as Record<string, unknown> | null));
    const defined = vals.filter((v) => v !== null) as number[];
    if (defined.length === 0) return -1;
    const best = row.higherIsBetter ? Math.max(...defined) : Math.min(...defined);
    return vals.findIndex((v) => v === best);
  };

  // Group metric rows
  const groups = Array.from(new Set(METRIC_ROWS.map((r) => r.group)));

  return (
    <div className="space-y-6">
      {/* Header */}
      <Link href="/strategies" className="inline-flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary transition-colors">
        <ArrowLeft className="w-3.5 h-3.5" /> Back to Strategies
      </Link>

      <div className="flex items-center gap-3">
        <GitCompare className="w-8 h-8 text-purple-400" />
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-text-primary">Strategy Comparison</h1>
          <p className="text-sm text-text-secondary mt-0.5">Side-by-side health metrics for up to 3 strategies. Best value in each row is highlighted green.</p>
        </div>
      </div>

      {isLoading && (
        <div className="space-y-4">
          <Skeleton className="h-24 w-full bg-bg-elevated" />
          <Skeleton className="h-64 w-full bg-bg-elevated" />
        </div>
      )}

      {isError && (
        <div className="p-6 rounded-xl border border-rose-500/30 bg-rose-500/5 text-rose-400 text-sm font-medium">
          Failed to load comparison data. Please try again.
        </div>
      )}

      {!isLoading && !isError && cols.length > 0 && (
        <div className="rounded-2xl border border-border-default bg-bg-surface overflow-hidden">
          {/* Strategy header columns */}
          <div className={`grid border-b border-border-default`} style={{ gridTemplateColumns: `200px repeat(${cols.length}, 1fr)` }}>
            <div className="p-4 bg-bg-elevated/50 border-r border-border-default">
              <span className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">Metric</span>
            </div>
            {cols.map((s) => (
              <div key={s.id} className="p-4 bg-bg-elevated/30 border-r border-border-default last:border-r-0">
                <Link href={`/strategies/${s.id}`} className="hover:text-accent-blue transition-colors">
                  <h3 className="text-sm font-bold text-text-primary line-clamp-1">{s.name}</h3>
                </Link>
                <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                  <Badge variant="outline" className={`text-[9px] uppercase font-bold tracking-wider px-1.5 py-0.5 ${getStatusBadgeStyles(s.status)}`}>
                    {s.status}
                  </Badge>
                  <span className="text-[10px] text-text-secondary font-mono">V{s.version}</span>
                </div>
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {s.asset_classes.map((ac) => (
                    <span key={ac} className="text-[9px] bg-bg-elevated text-text-secondary px-1.5 py-0.5 rounded capitalize">{ac}</span>
                  ))}
                </div>
                {s.health ? (
                  <div className="flex items-center gap-1.5 mt-2">
                    <Activity className="w-3.5 h-3.5 text-accent-green" />
                    <span className="text-xs font-bold font-mono text-accent-green">{Math.round(Number(s.health.health_score))}%</span>
                    <span className="text-[10px] text-text-secondary">health</span>
                  </div>
                ) : (
                  <span className="text-[10px] text-text-secondary/50 mt-2 block">No health data</span>
                )}
              </div>
            ))}
          </div>

          {/* Metric rows grouped */}
          {groups.map((group) => {
            const rows = METRIC_ROWS.filter((r) => r.group === group);
            return (
              <div key={group}>
                {/* Group header */}
                <div className={`grid border-b border-border-default bg-bg-elevated/20`} style={{ gridTemplateColumns: `200px repeat(${cols.length}, 1fr)` }}>
                  <div className="px-4 py-2 col-span-full">
                    <span className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">{group}</span>
                  </div>
                </div>

                {rows.map((row) => {
                  const bestIdx = getBestIdx(row);
                  return (
                    <div key={row.label} className={`grid border-b border-border-default/50 hover:bg-bg-elevated/10 transition-colors`} style={{ gridTemplateColumns: `200px repeat(${cols.length}, 1fr)` }}>
                      <div className="px-4 py-3 border-r border-border-default/50 flex items-center">
                        <span className="text-xs text-text-secondary font-medium">{row.label}</span>
                      </div>
                      {cols.map((s, idx) => {
                        const rawVal = row.getValue(s.health as Record<string, unknown> | null);
                        const isBest = idx === bestIdx && rawVal !== null;
                        return (
                          <div key={s.id} className={`px-4 py-3 border-r border-border-default/50 last:border-r-0 flex items-center ${isBest ? 'bg-accent-green/5' : ''}`}>
                            {rawVal !== null ? (
                              <span className={`text-sm font-mono font-bold ${isBest ? 'text-accent-green' : 'text-text-primary'}`}>
                                {row.format(rawVal)}
                                {isBest && <TrendingUp className="inline w-3.5 h-3.5 ml-1.5 text-accent-green" />}
                              </span>
                            ) : (
                              <span className="text-xs text-text-secondary/40 italic">No data</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      {/* Legend */}
      {!isLoading && cols.length > 0 && (
        <div className="flex items-center gap-4 text-xs text-text-secondary p-4 rounded-xl bg-bg-surface border border-border-default">
          <div className="flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-accent-green" />
            <span>Best value in row (green highlight)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-text-secondary/50" />
            <span>&quot;No data&quot; = strategy has no health metrics calculated yet</span>
          </div>
        </div>
      )}
    </div>
  );
}
