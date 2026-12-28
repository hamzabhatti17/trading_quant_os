'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useStrategies } from '@/hooks/use-strategies';
import { useStrategy } from '@/hooks/use-strategies';
import { useBacktestJob, startBacktest } from '@/hooks/use-backtest';
import { Strategy } from '@quant-os/shared-types';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { BacktestConfigPanel, BacktestConfig as PanelConfig } from '@/components/backtesting/BacktestConfigPanel';
import { ProgressIndicator } from '@/components/backtesting/ProgressIndicator';
import { OverviewTab } from '@/components/backtesting/OverviewTab';
import { TradesTab } from '@/components/backtesting/TradesTab';
import { BacktestChartTab } from '@/components/backtesting/BacktestChartTab';
import { ComparePairsTable } from '@/components/backtesting/ComparePairsTable';
import { ManualTradeForm } from '@/components/backtesting/ManualTradeForm';
import { PairBacktestResult, BacktestTrade } from '@/components/backtesting/backtest.types';
import {
  FlaskConical,
  ArrowLeft,
  RefreshCw,
  X,
  ListChecks,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';

const initialPanelConfig: PanelConfig = {
  strategyId: '',
  pairs: [],
  timeframe: '1h',
  startDate: new Date(new Date().getFullYear() - 5, 0, 1).toISOString().slice(0, 10),
  endDate: new Date().toISOString().slice(0, 10),
  initialCapital: 10000,
  riskPerTrade: 0.01,
  market: 'own',
};

function PairBacktestRow({
  result,
  isSelected,
  onSelect,
  onRemove,
  onUpdate,
}: {
  result: PairBacktestResult;
  isSelected: boolean;
  onSelect: () => void;
  onRemove: () => void;
  onUpdate: (jobId: string, patch: Partial<PairBacktestResult>) => void;
}) {
  const job = useBacktestJob(result.jobId || null);
  const { jobId, percent, message, status, report, trades, error: jobError } = result;

  // Hand the polled job to the page, which owns the results.
  useEffect(() => {
    if (!jobId || !job.status) return;
    if (job.error) onUpdate(jobId, { status: 'failed', error: job.error });
    else if (job.report) onUpdate(jobId, { status: 'complete', percent: 100, report: job.report, trades: job.trades });
    else onUpdate(jobId, { percent: job.percent, message: job.message });
  }, [jobId, job.status, job.percent, job.message, job.report, job.trades, job.error, onUpdate]);

  return (
    <div
      className={cn(
        'p-3 rounded-lg border bg-bg-elevated/50 transition-colors',
        isSelected ? 'border-accent-blue/50 bg-accent-blue/5' : 'border-border-default hover:border-accent-blue/30'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onSelect}
          className="flex-1 flex items-center gap-2 text-left"
        >
          <span
            className={cn(
              'w-2 h-2 rounded-full',
              status === 'complete' && 'bg-accent-green',
              status === 'failed' && 'bg-accent-orange',
              (status === 'running' || status === 'starting') && 'bg-accent-blue animate-pulse'
            )}
          />
          <span className="font-mono font-bold text-sm text-text-primary">{result.pair}</span>
          {report && (
            <span className="text-[10px] font-mono text-text-secondary">
              {report.total_trades} trades · {(report.win_rate * 100).toFixed(1)}% WR
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={onRemove}
          className="text-text-secondary hover:text-accent-orange transition-colors"
          title="Remove from list"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      {(status === 'running' || status === 'starting') && (
        <div className="mt-2 h-1.5 bg-bg-base rounded-full overflow-hidden">
          <div
            className="h-full bg-accent-blue transition-all duration-500"
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
      {(status === 'running' || status === 'starting') && message && (
        <p className="text-[10px] text-text-secondary mt-1 truncate">{message}</p>
      )}
      {status === 'failed' && (
        <p className="text-[10px] text-accent-orange mt-1">
          {jobError || 'Failed'}
        </p>
      )}
      {trades && trades.length > 0 && (
        <p className="text-[10px] text-text-secondary mt-1">{trades.length} trades loaded</p>
      )}
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center p-12 text-center min-h-[420px] rounded-2xl border border-dashed border-border-default bg-bg-surface/30">
      <div className="w-14 h-14 rounded-full bg-bg-elevated border border-border-default flex items-center justify-center mb-4">
        <FlaskConical className="w-7 h-7 text-text-secondary" />
      </div>
      <h3 className="text-lg font-bold text-text-primary">No backtest results yet</h3>
      <p className="text-sm text-text-secondary max-w-sm mt-1">
        Configure a strategy and run your first backtest to see results here.
      </p>
    </div>
  );
}

export default function BacktestingLabPage() {
  const searchParams = useSearchParams();
  const urlStrategyId = searchParams.get('strategy_id');

  const { data: strategiesData, isLoading: isStrategiesLoading } = useStrategies({
    status: undefined,
    limit: 100,
  });
  const strategies = strategiesData?.items || [];

  const { data: urlStrategy } = useStrategy(urlStrategyId || '');

  const [panelConfig, setPanelConfig] = useState<PanelConfig>(initialPanelConfig);
  const [selectedStrategy, setSelectedStrategy] = useState<Strategy | null>(null);
  const [pairResults, setPairResults] = useState<PairBacktestResult[]>([]);
  const [selectedPair, setSelectedPair] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [selectedTrade, setSelectedTrade] = useState<BacktestTrade | null>(null);

  // Pre-select strategy from URL ?strategy_id=...
  useEffect(() => {
    if (urlStrategy && urlStrategy.id !== panelConfig.strategyId) {
      const rules = (urlStrategy.rules_json || {}) as Record<string, unknown>;
      const tf = (rules.timeframes as { signal_tf?: string } | undefined)?.signal_tf ?? '1h';
      setSelectedStrategy(urlStrategy);
      setPanelConfig((prev) => ({
        ...prev,
        strategyId: urlStrategy.id,
        pairs: urlStrategy.supported_pairs,
        timeframe: tf,
      }));
    }
  }, [urlStrategy, panelConfig.strategyId]);

  // ── Derive aggregations from pair results ──
  const completedResults = useMemo(
    () => pairResults.filter((r) => r.status === 'complete' && r.report),
    [pairResults]
  );
  const activeResult = useMemo(
    () => pairResults.find((r) => r.pair === selectedPair && r.report) || null,
    [pairResults, selectedPair]
  );
  const isAnyRunning = pairResults.some(
    (r) => r.status === 'running' || r.status === 'starting'
  );

  // Auto-select the first complete result once one finishes
  useEffect(() => {
    if (!selectedPair && completedResults.length > 0) {
      const first = completedResults[0];
      if (first) setSelectedPair(first.pair);
    }
  }, [completedResults, selectedPair]);

  const handleStrategyChange = useCallback((strategy: Strategy | null) => {
    setSelectedStrategy(strategy);
    if (!strategy) {
      setPanelConfig((prev) => ({ ...prev, strategyId: '', pairs: [] }));
    }
  }, []);

  const handleRun = useCallback(async () => {
    if (!selectedStrategy) {
      toast.error('Pick a strategy first');
      return;
    }
    if (panelConfig.pairs.length === 0) {
      toast.error('Select at least one pair');
      return;
    }
    if (!panelConfig.startDate || !panelConfig.endDate) {
      toast.error('Pick a valid date range');
      return;
    }
    if (new Date(panelConfig.startDate) >= new Date(panelConfig.endDate)) {
      toast.error('Start date must be before end date');
      return;
    }

    // One job per pair; the engine works through them one after another.
    const newResults: PairBacktestResult[] = panelConfig.pairs.map((pair) => ({
      pair,
      jobId: '',
      status: 'starting' as const,
      percent: 0,
      message: 'Queued…',
      report: null,
      trades: [],
    }));
    setPairResults((prev) => [
      ...prev.filter((p) => !panelConfig.pairs.includes(p.pair)),
      ...newResults,
    ]);
    setSelectedPair(null);
    setSelectedTrade(null);
    setActiveTab('overview');

    await Promise.all(
      panelConfig.pairs.map(async (pair) => {
        try {
          const res = await startBacktest({
            strategy_id: selectedStrategy.id,
            pair,
            start_date: panelConfig.startDate,
            end_date: panelConfig.endDate,
            initial_capital: panelConfig.initialCapital,
            risk_per_trade: panelConfig.riskPerTrade,
            market: panelConfig.market === 'own' ? undefined : panelConfig.market,
          });
          setPairResults((prev) =>
            prev.map((r) =>
              r.pair === pair && r.status === 'starting'
                ? { ...r, jobId: res.job_id, status: 'running', message: 'Running…' }
                : r
            )
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to start backtest';
          setPairResults((prev) =>
            prev.map((r) =>
              r.pair === pair
                ? { ...r, status: 'failed', error: msg }
                : r
            )
          );
          toast.error(`Failed to start backtest for ${pair}`, { description: msg });
        }
      })
    );

    if (panelConfig.pairs.length > 1) {
      toast.info('Multi-pair backtest started', {
        description: `${panelConfig.pairs.length} pairs, one after another.`,
      });
    } else {
      toast.success('Backtest started', {
        description: `Running on ${panelConfig.pairs[0]}`,
      });
    }
  }, [panelConfig, selectedStrategy]);

  const handleJobUpdate = useCallback((jobId: string, patch: Partial<PairBacktestResult>) => {
    setPairResults((prev) => prev.map((r) => (r.jobId === jobId ? { ...r, ...patch } : r)));
  }, []);

  const handleRemovePair = useCallback((pair: string) => {
    setPairResults((prev) => prev.filter((r) => r.pair !== pair));
    setSelectedPair((curr) => (curr === pair ? null : curr));
  }, []);

  const handleClearAll = useCallback(() => {
    setPairResults([]);
    setSelectedPair(null);
    setSelectedTrade(null);
  }, []);

  const canRun = !!selectedStrategy && panelConfig.pairs.length > 0;

  return (
    <div className="space-y-6">
      {/* HEADER */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4 border-b border-border-default pb-6">
        <div className="space-y-2">
          <Link
            href="/strategies"
            className="inline-flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Strategies
          </Link>
          <h1 className="text-3xl font-extrabold tracking-tight text-text-primary flex items-center gap-3">
            <FlaskConical className="w-8 h-8 text-accent-blue" />
            Backtesting Lab
          </h1>
          <p className="text-sm text-text-secondary">
            Run historical backtests with HTF / MTF / LTF analysis and per-trade breakdown.
          </p>
        </div>
        {pairResults.length > 0 && (
          <Button
            variant="outline"
            onClick={handleClearAll}
            className="border-border-default bg-bg-elevated text-text-primary hover:border-accent-orange/40 hover:text-accent-orange"
          >
            <Trash2 className="w-4 h-4" />
            Clear all
          </Button>
        )}
        <ManualTradeForm
          strategies={strategies}
          selectedStrategy={selectedStrategy}
          defaultPair={panelConfig.pairs[0] ?? selectedStrategy?.supported_pairs?.[0]}
          onCreated={(signalId) => {
            toast.success('Signal created', {
              description: `Signal ${signalId.slice(0, 8)} added to your history.`,
            });
          }}
        />
      </div>

      {/* TWO-COLUMN LAYOUT */}
      <div className="flex flex-col xl:flex-row gap-6 items-start">
        {/* LEFT: CONFIGURATION */}
        <BacktestConfigPanel
          strategies={strategies}
          selectedStrategy={selectedStrategy}
          config={panelConfig}
          onConfigChange={setPanelConfig}
          onStrategyChange={handleStrategyChange}
          isRunning={isAnyRunning}
          onRun={handleRun}
          canRun={canRun}
        />

        {/* RIGHT: RESULTS */}
        <div className="flex-1 min-w-0 space-y-4">
          {isStrategiesLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-10 w-full bg-bg-elevated" />
              <Skeleton className="h-32 w-full bg-bg-elevated" />
              <Skeleton className="h-64 w-full bg-bg-elevated" />
            </div>
          ) : pairResults.length === 0 ? (
            <EmptyState />
          ) : (
            <>
              {/* PER-PAIR PROGRESS + PAIR SWITCHER */}
              <div className="p-4 rounded-xl border border-border-default bg-bg-surface space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ListChecks className="w-4 h-4 text-accent-blue" />
                    <h2 className="text-sm font-bold text-text-primary uppercase tracking-wider">
                      Backtest Jobs
                    </h2>
                    <span className="text-[10px] font-mono text-text-secondary">
                      {pairResults.length} pair{pairResults.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  {isAnyRunning && (
                    <div className="flex items-center gap-1.5 text-xs text-accent-blue">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span className="font-bold">Polling…</span>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {pairResults.map((result) => (
                    <PairBacktestRow
                      key={result.pair}
                      result={result}
                      isSelected={result.pair === selectedPair}
                      onSelect={() => setSelectedPair(result.pair)}
                      onRemove={() => handleRemovePair(result.pair)}
                      onUpdate={handleJobUpdate}
                    />
                  ))}
                </div>
              </div>

              {/* COMPARE PAIRS (when multiple results) */}
              {pairResults.length > 1 && completedResults.length > 0 && (
                <ComparePairsTable results={pairResults} />
              )}

              {/* ACTIVE RESULT TABS */}
              {activeResult && activeResult.report ? (
                <div className="space-y-4">
                  <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
                    <div className="flex items-center justify-between flex-wrap gap-3">
                      <TabsList className="bg-bg-surface border border-border-default p-1 rounded-lg h-auto">
                        {[
                          { v: 'overview', l: 'Overview' },
                          { v: 'trades', l: `Trades (${activeResult.trades.length})` },
                          { v: 'chart', l: 'Chart' },
                        ].map((t) => (
                          <TabsTrigger
                            key={t.v}
                            value={t.v}
                            className="text-xs font-bold px-4 py-1.5 rounded-md data-[state=active]:bg-bg-elevated data-[state=active]:text-accent-blue"
                          >
                            {t.l}
                          </TabsTrigger>
                        ))}
                      </TabsList>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono text-text-secondary">
                          {selectedStrategy?.name} · v{selectedStrategy?.version}
                        </span>
                        <span className="text-xs font-mono font-bold text-accent-blue">
                          {activeResult.pair}
                        </span>
                      </div>
                    </div>

                    <TabsContent value="overview" className="focus:outline-none">
                      <OverviewTab report={activeResult.report} trades={activeResult.trades} />
                    </TabsContent>

                    <TabsContent value="trades" className="focus:outline-none">
                      <TradesTab
                        trades={activeResult.trades}
                        pair={activeResult.pair}
                        strategyName={selectedStrategy?.name || 'Strategy'}
                        onSelectTrade={(t) => {
                          setSelectedTrade(t);
                          setActiveTab('chart');
                        }}
                        selectedTradeEntryTime={selectedTrade?.entry_time ?? null}
                      />
                    </TabsContent>

                    <TabsContent value="chart" className="focus:outline-none">
                      <BacktestChartTab
                        trades={activeResult.trades}
                        pair={activeResult.pair}
                        timeframe={panelConfig.timeframe}
                        selectedTrade={selectedTrade}
                      />
                    </TabsContent>
                  </Tabs>
                </div>
              ) : (
                <div className="space-y-3">
                  {pairResults
                    .filter((r) => r.status === 'running' || r.status === 'starting')
                    .map((r) => (
                      <ProgressIndicator
                        key={r.pair}
                        percent={r.percent}
                        message={r.message}
                        status={r.status}
                        pair={r.pair}
                      />
                    ))}
                  {pairResults.some((r) => r.status === 'running' || r.status === 'starting') && (
                    <p className="text-[10px] text-text-secondary italic text-center">
                      Results appear here when the run finishes. Long periods on small timeframes take several minutes.
                    </p>
                  )}
                  {pairResults.every((r) => r.status === 'failed') && (
                    <div className="p-4 rounded-xl border border-accent-orange/30 bg-accent-orange/5 text-center text-sm text-accent-orange">
                      No backtest finished. The reason is shown next to each pair above.
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
