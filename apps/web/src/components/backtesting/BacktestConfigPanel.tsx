'use client';

import React from 'react';
import { Strategy, StrategyStatus } from '@quant-os/shared-types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Play, Settings2, Calendar, DollarSign, Percent } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CostMarket } from './backtest.types';

export interface BacktestConfig {
  strategyId: string;
  pairs: string[];
  timeframe: string;
  startDate: string;
  endDate: string;
  initialCapital: number;
  riskPerTrade: number;
  /** 'own' = the costs set in the strategy; only that run counts for promotion. */
  market: CostMarket | 'own';
}

interface BacktestConfigPanelProps {
  strategies: Strategy[];
  selectedStrategy: Strategy | null;
  config: BacktestConfig;
  onConfigChange: (next: BacktestConfig) => void;
  onStrategyChange: (strategy: Strategy | null) => void;
  isRunning: boolean;
  onRun: () => void;
  canRun: boolean;
}

const QUICK_RANGES = [
  { label: '1Y', years: 1 },
  { label: '3Y', years: 3 },
  { label: '5Y', years: 5 },
  { label: '10Y', years: 10 },
];

const MARKET_OPTIONS: { value: BacktestConfig['market']; label: string }[] = [
  { value: 'own', label: "Strategy's own" },
  { value: 'spot', label: 'Compare: spot' },
  { value: 'futures_taker', label: 'Compare: futures (taker)' },
  { value: 'futures_maker', label: 'Compare: futures (maker)' },
];

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function yearsAgoIso(years: number): string {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
}

function toNumber(value: string, fallback: number): number {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
}

export function BacktestConfigPanel({
  strategies,
  selectedStrategy,
  config,
  onConfigChange,
  onStrategyChange,
  isRunning,
  onRun,
  canRun,
}: BacktestConfigPanelProps) {
  const availableStrategies = strategies.filter((s) => s.status !== StrategyStatus.Retired);

  const updateField = <K extends keyof BacktestConfig>(key: K, value: BacktestConfig[K]) => {
    onConfigChange({ ...config, [key]: value });
  };

  const togglePair = (pair: string) => {
    const next = config.pairs.includes(pair)
      ? config.pairs.filter((p) => p !== pair)
      : [...config.pairs, pair];
    updateField('pairs', next);
  };

  const applyQuickRange = (years: number) => {
    onConfigChange({
      ...config,
      startDate: yearsAgoIso(years),
      endDate: todayIso(),
    });
  };

  const handleStrategyPick = (id: string) => {
    const strat = availableStrategies.find((s) => s.id === id) ?? null;
    onStrategyChange(strat);
    if (!strat) {
      updateField('strategyId', '');
      return;
    }
    const rules = (strat.rules_json || {}) as Record<string, unknown>;
    const tf = (rules.timeframes as { signal_tf?: string } | undefined)?.signal_tf ?? '1h';
    onConfigChange({
      ...config,
      strategyId: strat.id,
      pairs: strat.supported_pairs,
      timeframe: tf,
    });
  };

  return (
    <div className="w-[400px] flex-shrink-0 space-y-4">
      <div className="p-4 rounded-xl border border-border-default bg-bg-surface space-y-4">
        <div className="flex items-center gap-2 border-b border-border-default pb-3">
          <Settings2 className="w-4 h-4 text-accent-blue" />
          <h2 className="text-sm font-bold text-text-primary uppercase tracking-wider">
            Backtest Configuration
          </h2>
        </div>

        {/* STRATEGY SELECTOR */}
        <div className="space-y-1.5">
          <Label className="text-xs text-text-secondary font-semibold">Strategy</Label>
          <Select
            value={config.strategyId || undefined}
            onValueChange={handleStrategyPick}
          >
            <SelectTrigger className="bg-bg-elevated border-border-default text-text-primary h-9.5">
              <SelectValue placeholder="Select a strategy…" />
            </SelectTrigger>
            <SelectContent className="bg-bg-surface border-border-default text-text-primary">
              {availableStrategies.length === 0 ? (
                <SelectItem value="__none__" disabled>
                  No strategies available
                </SelectItem>
              ) : (
                availableStrategies.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name} <span className="text-text-secondary">· v{s.version}</span>
                  </SelectItem>
                ))
              )}
            </SelectContent>
          </Select>
          {selectedStrategy && (
            <p className="text-[10px] text-text-secondary">
              {selectedStrategy.asset_classes.join(', ')} · Min RR 1:{selectedStrategy.min_rr_to_generate}
            </p>
          )}
        </div>

        {/* PAIRS */}
        <div className="space-y-1.5">
          <Label className="text-xs text-text-secondary font-semibold">Pairs</Label>
          {selectedStrategy && selectedStrategy.supported_pairs.length > 0 ? (
            <div className="grid grid-cols-2 gap-1.5 p-2 rounded-md bg-bg-elevated border border-border-default max-h-40 overflow-y-auto">
              {selectedStrategy.supported_pairs.map((p) => {
                const checked = config.pairs.includes(p);
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => togglePair(p)}
                    className={cn(
                      'flex items-center gap-2 px-2 py-1.5 rounded text-xs font-mono font-semibold border transition-colors text-left',
                      checked
                        ? 'bg-accent-blue/15 border-accent-blue/40 text-accent-blue'
                        : 'bg-bg-base/40 border-border-default/60 text-text-secondary hover:border-accent-blue/30 hover:text-text-primary'
                    )}
                  >
                    <span
                      className={cn(
                        'w-3.5 h-3.5 rounded-sm border flex items-center justify-center text-[9px]',
                        checked
                          ? 'bg-accent-blue border-accent-blue text-white'
                          : 'border-border-default'
                      )}
                    >
                      {checked ? '✓' : ''}
                    </span>
                    {p}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-[10px] text-text-secondary italic px-1">
              Select a strategy to load its supported pairs.
            </p>
          )}
        </div>

        {/* COSTS */}
        <div className="space-y-1.5">
          <Label className="text-xs text-text-secondary font-semibold">Fees, slippage and funding</Label>
          <Select
            value={config.market}
            onValueChange={(v) => updateField('market', v as BacktestConfig['market'])}
          >
            <SelectTrigger className="bg-bg-elevated border-border-default text-text-primary h-9.5">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-bg-surface border-border-default text-text-primary">
              {MARKET_OPTIONS.map((m) => (
                <SelectItem key={m.value} value={m.value}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-[10px] text-text-secondary">
            Signals on {config.timeframe} candles. Only a run with the strategy&apos;s own costs counts for
            promotion.
          </p>
        </div>

        {/* DATE RANGE */}
        <div className="space-y-1.5">
          <Label className="text-xs text-text-secondary font-semibold flex items-center gap-1.5">
            <Calendar className="w-3 h-3" /> Date Range
          </Label>
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="date"
              value={config.startDate}
              onChange={(e) => updateField('startDate', e.target.value)}
              className="bg-bg-elevated border-border-default text-text-primary h-9.5 text-xs"
            />
            <Input
              type="date"
              value={config.endDate}
              onChange={(e) => updateField('endDate', e.target.value)}
              className="bg-bg-elevated border-border-default text-text-primary h-9.5 text-xs"
            />
          </div>
          <div className="grid grid-cols-4 gap-1.5 pt-1">
            {QUICK_RANGES.map((r) => (
              <Button
                key={r.label}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => applyQuickRange(r.years)}
                className="h-7 text-[10px] font-bold border-border-default bg-bg-elevated text-text-secondary hover:text-text-primary hover:border-accent-blue/50"
              >
                {r.label}
              </Button>
            ))}
          </div>
        </div>

        {/* CAPITAL */}
        <div className="space-y-1.5">
          <Label className="text-xs text-text-secondary font-semibold flex items-center gap-1.5">
            <DollarSign className="w-3 h-3" /> Initial Capital
          </Label>
          <Input
            type="number"
            min="100"
            step="100"
            value={config.initialCapital}
            onChange={(e) => updateField('initialCapital', toNumber(e.target.value, 10000))}
            className="bg-bg-elevated border-border-default text-text-primary h-9.5 text-sm font-mono"
          />
        </div>

        {/* RISK */}
        <div className="space-y-1.5">
          <Label className="text-xs text-text-secondary font-semibold flex items-center gap-1.5">
            <Percent className="w-3 h-3" /> Risk per Trade
          </Label>
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min="0.1"
              max="10"
              step="0.1"
              value={(config.riskPerTrade * 100).toFixed(1)}
              onChange={(e) =>
                updateField('riskPerTrade', toNumber(e.target.value, 1) / 100)
              }
              className="bg-bg-elevated border-border-default text-text-primary h-9.5 text-sm font-mono"
            />
            <span className="text-xs text-text-secondary">%</span>
          </div>
        </div>

        <Button
          onClick={onRun}
          disabled={!canRun || isRunning}
          className="w-full h-10 bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-bold flex items-center justify-center gap-2 shadow-md shadow-accent-blue/15"
        >
          <Play className="w-4 h-4" />
          {isRunning ? 'Running…' : 'Run Backtest'}
        </Button>
      </div>
    </div>
  );
}
