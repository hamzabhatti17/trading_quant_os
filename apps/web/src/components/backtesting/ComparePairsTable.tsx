'use client';

import React, { useMemo } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { GitCompare, Trophy } from 'lucide-react';
import { PairBacktestResult } from './backtest.types';
import { cn } from '@/lib/utils';

interface ComparePairsTableProps {
  results: PairBacktestResult[];
}

interface Row {
  pair: string;
  winRate: number;
  profitFactor: number;
  maxDrawdown: number;
  rCapture: number;
  bestSession: string | null;
  trades: number;
  status: string;
}

function humanize(value: string): string {
  if (!value) return '—';
  return value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function ComparePairsTable({ results }: ComparePairsTableProps) {
  const rows: Row[] = useMemo(() => {
    return results.map((r) => {
      const report = r.report;
      if (!report) {
        return {
          pair: r.pair,
          winRate: 0,
          profitFactor: 0,
          maxDrawdown: 0,
          rCapture: 0,
          bestSession: null,
          trades: 0,
          status: r.status,
        };
      }
      // Best session by win_rate
      const sessions = Object.entries(report.session_stats || {});
      let bestSession: string | null = null;
      if (sessions.length > 0) {
        const sorted = [...sessions].sort((a, b) => b[1].win_rate - a[1].win_rate);
        bestSession = sorted[0]?.[0] ?? null;
      }
      return {
        pair: r.pair,
        winRate: report.win_rate,
        profitFactor: report.profit_factor,
        maxDrawdown: report.max_drawdown,
        rCapture: report.r_capture_rate,
        bestSession,
        trades: report.total_trades,
        status: r.status,
      };
    });
  }, [results]);

  if (rows.length === 0) return null;

  // For each metric (excluding pair / status / best session / trades) find the best value.
  // Best Win Rate: highest
  // Best PF: highest
  // Best Max DD: highest (closest to 0) since max_drawdown is negative
  // Best R-Capture: highest
  const bestByMetric = {
    winRate: Math.max(...rows.map((r) => r.winRate)),
    profitFactor: Math.max(...rows.map((r) => r.profitFactor)),
    maxDrawdown: Math.max(...rows.map((r) => r.maxDrawdown)), // negative closest to 0
    rCapture: Math.max(...rows.map((r) => r.rCapture)),
  };

  const highlightClass = 'text-accent-green font-bold';

  return (
    <div className="p-5 rounded-xl border border-border-default bg-bg-surface space-y-3">
      <div className="flex items-center gap-2">
        <GitCompare className="w-4 h-4 text-accent-blue" />
        <h3 className="text-sm font-bold text-text-primary uppercase tracking-wider">
          Compare Pairs
        </h3>
        <Badge variant="outline" className="border-border-default bg-bg-elevated text-text-secondary text-[10px] font-mono">
          {rows.length} pairs
        </Badge>
      </div>

      <div className="rounded-md border border-border-default overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow className="border-b border-border-default/60">
              <TableHead className="h-9 text-[10px] text-text-secondary uppercase font-bold">Pair</TableHead>
              <TableHead className="h-9 text-[10px] text-text-secondary uppercase font-bold text-right">Trades</TableHead>
              <TableHead className="h-9 text-[10px] text-text-secondary uppercase font-bold text-right">Win Rate</TableHead>
              <TableHead className="h-9 text-[10px] text-text-secondary uppercase font-bold text-right">Profit Factor</TableHead>
              <TableHead className="h-9 text-[10px] text-text-secondary uppercase font-bold text-right">Max DD</TableHead>
              <TableHead className="h-9 text-[10px] text-text-secondary uppercase font-bold text-right">R-Capture</TableHead>
              <TableHead className="h-9 text-[10px] text-text-secondary uppercase font-bold">Best Session</TableHead>
              <TableHead className="h-9 text-[10px] text-text-secondary uppercase font-bold">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const isWRBest = row.winRate === bestByMetric.winRate && row.trades > 0;
              const isPFBest = row.profitFactor === bestByMetric.profitFactor && row.trades > 0;
              const isDDBest = row.maxDrawdown === bestByMetric.maxDrawdown && row.trades > 0;
              const isRCBest = row.rCapture === bestByMetric.rCapture && row.trades > 0;
              return (
                <TableRow key={row.pair} className="border-b border-border-default/30 hover:bg-bg-elevated/40">
                  <TableCell className="py-2 text-xs font-mono font-bold text-text-primary">
                    <div className="flex items-center gap-1.5">
                      {row.pair}
                      {(isWRBest || isPFBest || isDDBest || isRCBest) && (
                        <Trophy className="w-3 h-3 text-accent-yellow" />
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="py-2 text-xs font-mono text-right text-text-primary">
                    {row.trades}
                  </TableCell>
                  <TableCell className={cn('py-2 text-xs font-mono text-right', isWRBest ? highlightClass : 'text-text-primary')}>
                    {(row.winRate * 100).toFixed(1)}%
                  </TableCell>
                  <TableCell className={cn('py-2 text-xs font-mono text-right', isPFBest ? highlightClass : 'text-text-primary')}>
                    {Number.isFinite(row.profitFactor) ? row.profitFactor.toFixed(2) : '∞'}
                  </TableCell>
                  <TableCell className={cn('py-2 text-xs font-mono text-right', isDDBest ? highlightClass : 'text-accent-orange')}>
                    {(row.maxDrawdown * 100).toFixed(1)}%
                  </TableCell>
                  <TableCell className={cn('py-2 text-xs font-mono text-right', isRCBest ? highlightClass : 'text-text-primary')}>
                    {(row.rCapture * 100).toFixed(1)}%
                  </TableCell>
                  <TableCell className="py-2 text-xs text-text-secondary">
                    {row.bestSession ? humanize(row.bestSession) : '—'}
                  </TableCell>
                  <TableCell className="py-2">
                    <Badge
                      variant="outline"
                      className={cn(
                        'text-[10px] uppercase font-bold px-1.5 py-0.5',
                        row.status === 'complete' && 'border-accent-green/30 text-accent-green bg-accent-green/10',
                        row.status === 'failed' && 'border-accent-orange/30 text-accent-orange bg-accent-orange/10',
                        (row.status === 'running' || row.status === 'starting') && 'border-accent-blue/30 text-accent-blue bg-accent-blue/10'
                      )}
                    >
                      {row.status}
                    </Badge>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <p className="text-[10px] text-text-secondary italic">
        Best value per metric is highlighted in green. Max DD column is highlighted when the value is closest to zero (least drawdown).
      </p>
    </div>
  );
}
