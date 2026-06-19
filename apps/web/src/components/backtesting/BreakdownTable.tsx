'use client';

import React from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatRR } from '@quant-os/shared-utils';
import { cn } from '@/lib/utils';

export interface BreakdownRow {
  key: string;
  label: string;
  count: number;
  win_rate: number;
  avg_rr: number;
}

interface BreakdownTableProps {
  title: string;
  icon?: React.ReactNode;
  data: Record<string, { count: number; win_rate: number; avg_rr: number }> | null | undefined;
  className?: string;
  showAvgRR?: boolean;
}

function humanize(value: string): string {
  if (!value) return '—';
  return value
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function BreakdownTable({
  title,
  icon,
  data,
  className,
  showAvgRR = true,
}: BreakdownTableProps) {
  const rows: BreakdownRow[] = Object.entries(data || {}).map(([key, val]) => ({
    key,
    label: humanize(key),
    count: val.count ?? 0,
    win_rate: val.win_rate ?? 0,
    avg_rr: val.avg_rr ?? 0,
  }));

  return (
    <div className={cn('p-4 rounded-xl border border-border-default bg-bg-surface space-y-3', className)}>
      <h3 className="text-xs font-bold text-text-primary uppercase tracking-wider flex items-center gap-1.5">
        {icon}
        {title}
      </h3>
      {rows.length === 0 ? (
        <p className="text-[10px] text-text-secondary italic">No data</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="border-b border-border-default/60">
              <TableHead className="h-7 text-[10px] text-text-secondary uppercase font-bold">Bucket</TableHead>
              <TableHead className="h-7 text-[10px] text-text-secondary uppercase font-bold text-right">Trades</TableHead>
              <TableHead className="h-7 text-[10px] text-text-secondary uppercase font-bold text-right">WR</TableHead>
              {showAvgRR && (
                <TableHead className="h-7 text-[10px] text-text-secondary uppercase font-bold text-right">Avg RR</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.key} className="border-b border-border-default/30 hover:bg-bg-elevated/40">
                <TableCell className="py-1.5 text-xs text-text-primary font-medium">
                  {row.label}
                </TableCell>
                <TableCell className="py-1.5 text-xs font-mono text-text-primary text-right">
                  {row.count}
                </TableCell>
                <TableCell className="py-1.5 text-xs font-mono text-right">
                  <span
                    className={cn(
                      'font-bold',
                      row.win_rate >= 0.55
                        ? 'text-accent-green'
                        : row.win_rate >= 0.45
                        ? 'text-accent-yellow'
                        : 'text-accent-orange'
                    )}
                  >
                    {(row.win_rate * 100).toFixed(1)}%
                  </span>
                </TableCell>
                {showAvgRR && (
                  <TableCell className="py-1.5 text-xs font-mono text-text-primary text-right">
                    {formatRR(row.avg_rr)}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
