'use client';

import React, { useMemo, useState } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { BacktestTrade, BacktestOutcome } from './backtest.types';
import { formatRR } from '@quant-os/shared-utils';
import { Download, Search, ArrowUpDown, ListOrdered, FileText } from 'lucide-react';
import { cn } from '@/lib/utils';

interface TradesTabProps {
  trades: BacktestTrade[];
  pair: string;
  strategyName: string;
  onSelectTrade?: (trade: BacktestTrade) => void;
  selectedTradeEntryTime?: string | null;
}

type SortKey =
  | 'entry_time'
  | 'pair'
  | 'direction'
  | 'entry_price'
  | 'planned_rr'
  | 'actual_rr'
  | 'outcome'
  | 'session'
  | 'htf_bias'
  | 'max_favorable_r';

const outcomeStyles: Record<BacktestOutcome, string> = {
  win: 'bg-accent-green/15 text-accent-green border-accent-green/30',
  loss: 'bg-accent-orange/15 text-accent-orange border-accent-orange/30',
  breakeven: 'bg-bg-elevated text-text-secondary border-border-default',
  early_exit: 'bg-accent-yellow/15 text-accent-yellow border-accent-yellow/30',
  expired: 'bg-bg-elevated/60 text-text-secondary border-border-default/40',
  not_taken: 'bg-bg-elevated/60 text-text-secondary border-border-default/40',
};

const rowStyles: Record<BacktestOutcome, string> = {
  win: 'hover:bg-accent-green/5',
  loss: 'hover:bg-accent-orange/5',
  breakeven: 'hover:bg-bg-elevated/30',
  early_exit: 'hover:bg-accent-yellow/5',
  expired: 'hover:bg-bg-elevated/20',
  not_taken: 'hover:bg-bg-elevated/20',
};

function humanize(value: string): string {
  if (!value) return '—';
  return value
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatPrice(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1000) return value.toFixed(2);
  if (value >= 1) return value.toFixed(4);
  return value.toFixed(6);
}

function toCsv(trades: BacktestTrade[]): string {
  const header = [
    'entry_time',
    'exit_time',
    'pair',
    'direction',
    'entry_price',
    'sl_price',
    'tp_price',
    'planned_rr',
    'actual_rr',
    'outcome',
    'pnl_r',
    'session',
    'market_regime',
    'htf_bias',
    'max_favorable_r',
    'max_adverse_r',
    'candles_in_trade',
  ];
  const rows = trades.map((t) => [
    t.entry_time,
    t.exit_time ?? '',
    t.pair,
    t.direction,
    t.entry_price,
    t.sl_price,
    t.tp_price,
    t.planned_rr,
    t.actual_rr ?? '',
    t.outcome,
    t.pnl_r,
    t.session,
    t.market_regime,
    t.htf_bias,
    t.max_favorable_r,
    t.max_adverse_r,
    t.candles_in_trade,
  ]);
  const lines = [header, ...rows].map((r) =>
    r.map((cell) => {
      const s = String(cell);
      if (s.includes(',') || s.includes('"') || s.includes('\n')) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    }).join(',')
  );
  return lines.join('\n');
}

function downloadFile(name: string, content: string, mime = 'text/csv') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function TradesTab({
  trades,
  pair,
  strategyName,
  onSelectTrade,
  selectedTradeEntryTime,
}: TradesTabProps) {
  const [search, setSearch] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState<BacktestOutcome | 'all'>('all');
  const [sortKey, setSortKey] = useState<SortKey>('entry_time');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return trades.filter((t) => {
      if (outcomeFilter !== 'all' && t.outcome !== outcomeFilter) return false;
      if (!term) return true;
      return (
        t.pair.toLowerCase().includes(term) ||
        t.direction.toLowerCase().includes(term) ||
        t.outcome.toLowerCase().includes(term) ||
        (t.session || '').toLowerCase().includes(term) ||
        (t.htf_bias || '').toLowerCase().includes(term) ||
        (t.market_regime || '').toLowerCase().includes(term)
      );
    });
  }, [trades, search, outcomeFilter]);

  const sorted = useMemo(() => {
    const arr = [...filtered];
    arr.sort((a, b) => {
      const dir = sortDir === 'asc' ? 1 : -1;
      const key = sortKey;
      const av = a[key as keyof BacktestTrade];
      const bv = b[key as keyof BacktestTrade];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === 'number' && typeof bv === 'number') {
        return (av - bv) * dir;
      }
      return String(av).localeCompare(String(bv)) * dir;
    });
    return arr;
  }, [filtered, sortKey, sortDir]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const handleExport = () => {
    const ts = new Date().toISOString().slice(0, 10);
    const safeStrategy = strategyName.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    const filename = `backtest-${safeStrategy}-${pair}-${ts}.csv`;
    downloadFile(filename, toCsv(sorted));
  };

  const SortableHead = ({ k, label, align = 'left' }: { k: SortKey; label: string; align?: 'left' | 'right' }) => (
    <TableHead
      className={cn(
        'h-9 text-[10px] text-text-secondary uppercase font-bold cursor-pointer select-none hover:text-text-primary',
        align === 'right' && 'text-right'
      )}
      onClick={() => handleSort(k)}
    >
      <span className={cn('inline-flex items-center gap-1', align === 'right' && 'flex-row-reverse')}>
        {label}
        <ArrowUpDown className={cn('w-3 h-3', sortKey === k ? 'text-accent-blue' : 'opacity-40')} />
      </span>
    </TableHead>
  );

  return (
    <div className="space-y-3 animate-in fade-in duration-200">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-border-default bg-bg-surface">
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-text-secondary" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by pair, direction, session…"
              className="pl-9 bg-bg-elevated border-border-default text-text-primary h-9.5 text-sm"
            />
          </div>
          <div className="flex items-center gap-1.5">
            {(['all', 'win', 'loss', 'expired', 'early_exit'] as const).map((o) => (
              <button
                key={o}
                onClick={() => setOutcomeFilter(o)}
                className={cn(
                  'px-2.5 h-7 rounded-md text-[10px] font-bold uppercase tracking-wider border transition-colors',
                  outcomeFilter === o
                    ? 'bg-accent-blue/15 border-accent-blue/40 text-accent-blue'
                    : 'bg-bg-elevated border-border-default text-text-secondary hover:text-text-primary'
                )}
              >
                {o.replace('_', ' ')}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="border-border-default bg-bg-elevated text-text-secondary font-mono">
            <ListOrdered className="w-3 h-3 mr-1" />
            {sorted.length} / {trades.length}
          </Badge>
          <Button
            variant="outline"
            onClick={handleExport}
            disabled={sorted.length === 0}
            className="h-9 border-border-default bg-bg-elevated text-text-primary hover:border-accent-blue/50"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </Button>
        </div>
      </div>

      <div className="rounded-xl border border-border-default bg-bg-surface overflow-hidden">
        <div className="max-h-[640px] overflow-y-auto">
          <Table>
            <TableHeader className="sticky top-0 bg-bg-surface z-10 border-b border-border-default">
              <TableRow>
                <TableHead className="h-9 text-[10px] text-text-secondary uppercase font-bold w-10">#</TableHead>
                <SortableHead k="entry_time" label="Time" />
                <SortableHead k="pair" label="Pair" />
                <SortableHead k="direction" label="Dir" />
                <SortableHead k="entry_price" label="Entry" align="right" />
                <TableHead className="h-9 text-[10px] text-text-secondary uppercase font-bold text-right">SL</TableHead>
                <TableHead className="h-9 text-[10px] text-text-secondary uppercase font-bold text-right">TP</TableHead>
                <SortableHead k="planned_rr" label="Plan RR" align="right" />
                <SortableHead k="actual_rr" label="Act RR" align="right" />
                <SortableHead k="outcome" label="Outcome" />
                <SortableHead k="session" label="Session" />
                <SortableHead k="htf_bias" label="HTF" />
                <TableHead className="h-9 text-[10px] text-text-secondary uppercase font-bold">Regime</TableHead>
                <SortableHead k="max_favorable_r" label="Max Fav" align="right" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={14} className="text-center text-xs text-text-secondary py-12">
                    <FileText className="w-5 h-5 mx-auto mb-2 opacity-50" />
                    No trades match the current filters.
                  </TableCell>
                </TableRow>
              ) : (
                sorted.map((t, idx) => {
                  const isSelected = selectedTradeEntryTime === t.entry_time;
                  return (
                    <TableRow
                      key={`${t.entry_time}-${idx}`}
                      onClick={() => onSelectTrade?.(t)}
                      className={cn(
                        'border-b border-border-default/40 cursor-pointer transition-colors',
                        rowStyles[t.outcome] || '',
                        isSelected && 'bg-accent-blue/10 border-accent-blue/40'
                      )}
                    >
                      <TableCell className="py-2 text-[10px] font-mono text-text-secondary">
                        {idx + 1}
                      </TableCell>
                      <TableCell className="py-2 text-xs font-mono text-text-primary whitespace-nowrap">
                        {t.entry_time ? new Date(t.entry_time).toISOString().slice(0, 16).replace('T', ' ') : '—'}
                      </TableCell>
                      <TableCell className="py-2 text-xs font-mono font-bold text-text-primary">
                        {t.pair}
                      </TableCell>
                      <TableCell className="py-2 text-xs">
                        <span
                          className={cn(
                            'px-1.5 py-0.5 rounded text-[10px] font-bold uppercase',
                            t.direction === 'long'
                              ? 'bg-accent-green/15 text-accent-green'
                              : 'bg-accent-orange/15 text-accent-orange'
                          )}
                        >
                          {t.direction}
                        </span>
                      </TableCell>
                      <TableCell className="py-2 text-xs font-mono text-right text-text-primary">
                        {formatPrice(t.entry_price)}
                      </TableCell>
                      <TableCell className="py-2 text-xs font-mono text-right text-text-secondary">
                        {formatPrice(t.sl_price)}
                      </TableCell>
                      <TableCell className="py-2 text-xs font-mono text-right text-text-secondary">
                        {formatPrice(t.tp_price)}
                      </TableCell>
                      <TableCell className="py-2 text-xs font-mono text-right text-text-primary">
                        {formatRR(t.planned_rr)}
                      </TableCell>
                      <TableCell className="py-2 text-xs font-mono text-right">
                        <span
                          className={cn(
                            'font-bold',
                            (t.actual_rr ?? 0) > 0
                              ? 'text-accent-green'
                              : (t.actual_rr ?? 0) < 0
                              ? 'text-accent-orange'
                              : 'text-text-secondary'
                          )}
                        >
                          {t.actual_rr != null ? `${t.actual_rr.toFixed(2)}R` : '—'}
                        </span>
                      </TableCell>
                      <TableCell className="py-2">
                        <Badge
                          variant="outline"
                          className={cn('text-[9px] uppercase font-bold px-1.5 py-0.5', outcomeStyles[t.outcome])}
                        >
                          {t.outcome.replace('_', ' ')}
                        </Badge>
                      </TableCell>
                      <TableCell className="py-2 text-xs text-text-secondary">
                        {humanize(t.session || '')}
                      </TableCell>
                      <TableCell className="py-2 text-xs text-text-secondary">
                        {humanize(t.htf_bias || '')}
                      </TableCell>
                      <TableCell className="py-2 text-xs text-text-secondary">
                        {humanize(t.market_regime || '')}
                      </TableCell>
                      <TableCell className="py-2 text-xs font-mono text-right">
                        <span
                          className={cn(
                            (t.max_favorable_r ?? 0) > 0 ? 'text-accent-green' : 'text-text-secondary'
                          )}
                        >
                          {(t.max_favorable_r ?? 0).toFixed(2)}R
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}
