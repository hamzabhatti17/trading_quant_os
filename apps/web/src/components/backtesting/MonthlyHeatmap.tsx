'use client';

import React, { useMemo } from 'react';
import { Calendar } from 'lucide-react';
import { cn } from '@/lib/utils';

interface MonthlyHeatmapProps {
  /** Map of "YYYY-MM" → monthly percent (e.g. 3.5 means +3.5%) */
  monthlyPnl: Record<string, number>;
  className?: string;
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function intensity(pct: number, max: number): string {
  const clamped = Math.max(-max, Math.min(max, pct));
  if (clamped >= 0) {
    const ratio = clamped / max;
    if (ratio < 0.2) return 'bg-accent-green/15 text-accent-green/80';
    if (ratio < 0.5) return 'bg-accent-green/30 text-accent-green';
    if (ratio < 0.8) return 'bg-accent-green/50 text-white';
    return 'bg-accent-green/70 text-white';
  }
  const ratio = Math.abs(clamped) / max;
  if (ratio < 0.2) return 'bg-accent-orange/15 text-accent-orange/80';
  if (ratio < 0.5) return 'bg-accent-orange/30 text-accent-orange';
  if (ratio < 0.8) return 'bg-accent-orange/50 text-white';
  return 'bg-accent-orange/70 text-white';
}

export function MonthlyHeatmap({ monthlyPnl, className }: MonthlyHeatmapProps) {
  const { rows, maxAbs } = useMemo(() => {
    const yearMap = new Map<string, Record<number, number>>();
    let max = 0;
    for (const [key, pct] of Object.entries(monthlyPnl || {})) {
      const [y, m] = key.split('-');
      const year = parseInt(y ?? '', 10);
      const month = parseInt(m ?? '', 10);
      if (!Number.isFinite(year) || !Number.isFinite(month)) continue;
      if (!yearMap.has(year.toString())) yearMap.set(year.toString(), {});
      const yearBucket = yearMap.get(year.toString());
      if (yearBucket) {
        yearBucket[month] = pct;
      }
      max = Math.max(max, Math.abs(pct));
    }
    const years = Array.from(yearMap.keys()).sort((a, b) => Number(a) - Number(b));
    return { rows: years.map((y) => ({ year: y, cells: yearMap.get(y) || {} })), maxAbs: max };
  }, [monthlyPnl]);

  if (rows.length === 0) {
    return (
      <div className={cn('p-6 rounded-xl border border-border-default bg-bg-surface text-center', className)}>
        <Calendar className="w-5 h-5 text-text-secondary mx-auto mb-2" />
        <p className="text-xs text-text-secondary">No monthly data available</p>
      </div>
    );
  }

  return (
    <div className={cn('p-5 rounded-xl border border-border-default bg-bg-surface space-y-3', className)}>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-text-primary flex items-center gap-2">
          <Calendar className="w-4 h-4 text-accent-blue" />
          Monthly Returns Heatmap
        </h3>
        <div className="flex items-center gap-1 text-[10px] text-text-secondary">
          <span className="w-3 h-3 rounded bg-accent-orange/70" />
          <span>Loss</span>
          <span className="w-3 h-3 rounded bg-bg-elevated border border-border-default ml-2" />
          <span>Flat</span>
          <span className="w-3 h-3 rounded bg-accent-green/70 ml-2" />
          <span>Profit</span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <div className="inline-grid gap-1 min-w-full" style={{ gridTemplateColumns: '60px repeat(12, minmax(48px, 1fr))' }}>
          {/* Header row */}
          <div />
          {MONTH_LABELS.map((m) => (
            <div key={m} className="text-[10px] font-bold text-text-secondary text-center">
              {m}
            </div>
          ))}

          {rows.map((row) => (
            <React.Fragment key={row.year}>
              <div className="text-xs font-mono font-bold text-text-primary self-center">
                {row.year}
              </div>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
                const pct = row.cells[m];
                if (pct === undefined) {
                  return (
                    <div
                      key={m}
                      className="h-9 rounded bg-bg-base/40 border border-border-default/30"
                    />
                  );
                }
                return (
                  <div
                    key={m}
                    title={`${row.year}-${String(m).padStart(2, '0')}: ${pct.toFixed(2)}%`}
                    className={cn(
                      'h-9 rounded flex items-center justify-center text-[10px] font-mono font-bold border border-border-default/20',
                      intensity(pct, Math.max(maxAbs, 0.01))
                    )}
                  >
                    {pct >= 0 ? '+' : ''}
                    {pct.toFixed(1)}
                  </div>
                );
              })}
            </React.Fragment>
          ))}
        </div>
      </div>
    </div>
  );
}
