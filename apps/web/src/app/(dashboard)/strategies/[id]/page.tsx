'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter, useParams, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ApiError, get } from '@/lib/api';
import {
  useStrategy,
  useStrategyHealth,
  useStrategyHealthHistory,
  useStrategySignals,
  useStrategyVersions,
  useTransitionStrategyStatus,
  useRecalcStrategyHealth,
} from '@/hooks/use-strategies';
import {
  useStrategyInsights,
  useGenerateInsights,
  useDismissInsight,
  useDismissAllInsights,
} from '@/hooks/use-ai-insights';
import { useSignals } from '@/hooks/use-signals';
import {
  useForwardTestProgress,
  MIN_FORWARD_DAYS,
  MIN_FORWARD_SIGNALS,
  MAX_WR_DEVIATION,
} from '@/hooks/use-forward-test-progress';
import {
  usePaperTradingStatus,
  OpenPaperTrade,
} from '@/hooks/use-paper-trading-status';
import { useStartPaperTrading } from '@/hooks/use-paper-trading-controls';
import { StrategyStatus, SignalStatus, Strategy } from '@quant-os/shared-types';
import { VALID_STRATEGY_TRANSITIONS } from '@quant-os/shared-utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Sheet } from '@/components/ui/sheet';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { StrategyForm } from '@/components/strategy/strategy-form';
import { formatDistanceToNow, parseISO } from 'date-fns';
import { toast } from 'sonner';
import {
  ArrowLeft, Cpu, Activity, AlertTriangle, Play, Edit, RefreshCw,
  ShieldAlert, Clock, Brain, Sparkles, X, ChevronRight,
  Sliders, TrendingUp, CheckCircle2, FlaskConical, GitBranch, Eye, ArrowRight,
  XCircle, LineChart, ExternalLink, BarChart3, Layers as LayersIcon,
} from 'lucide-react';

// ─── Helpers ──────────────────────────────────────────────────────────────────
interface StatsResponse {
  summary?: {
    total_count?: number;
    win_rate?: number;
    profit_factor?: number;
    r_capture_rate?: number;
    avg_actual_rr?: number;
    avg_planned_rr?: number;
  };
}

const getStatusBadgeStyles = (status: StrategyStatus) => {
  const styles: Record<StrategyStatus, string> = {
    [StrategyStatus.Draft]: 'bg-bg-elevated border-border-default text-text-secondary',
    [StrategyStatus.HistoricalPassed]: 'bg-accent-blue/10 border-accent-blue/30 text-accent-blue',
    [StrategyStatus.ForwardTesting]: 'bg-purple-500/10 border-purple-500/30 text-purple-400',
    [StrategyStatus.LiveApproved]: 'bg-accent-green/20 border-accent-green/40 text-accent-green',
    [StrategyStatus.Active]: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 font-semibold',
    [StrategyStatus.Degrading]: 'bg-accent-orange/15 border-accent-orange/30 text-accent-orange',
    [StrategyStatus.UnderReview]: 'bg-accent-yellow/15 border-accent-yellow/30 text-accent-yellow',
    [StrategyStatus.Retired]: 'bg-bg-elevated/40 border-border-default/40 text-text-secondary/60 line-through',
  };
  return styles[status] || 'bg-bg-elevated border-border-default text-text-secondary';
};

const formatPct = (val: number | undefined) =>
  val === undefined || val === null ? '--%' : `${Math.round(val * 100)}%`;

const formatDec = (val: number | undefined) =>
  val === undefined || val === null ? '--' : val.toFixed(2);

// Ordered lifecycle for the visual flow diagram
const LIFECYCLE_STEPS: StrategyStatus[] = [
  StrategyStatus.Draft,
  StrategyStatus.HistoricalPassed,
  StrategyStatus.ForwardTesting,
  StrategyStatus.LiveApproved,
  StrategyStatus.Active,
];
const SIDE_STATUSES: StrategyStatus[] = [
  StrategyStatus.Degrading,
  StrategyStatus.UnderReview,
  StrategyStatus.Retired,
];

// ─── Forward Test Progress Card ───────────────────────────────────────────────
function ProgressBar({ value, max, color }: { value: number; max: number; color: string }) {
  const pct = Math.min(100, Math.round((value / max) * 100));
  return (
    <div className="w-full bg-bg-elevated rounded-full h-2 overflow-hidden">
      <div
        className={`h-2 rounded-full transition-all duration-500 ${color}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

interface ForwardTestTabProps {
  strategy: Strategy;
  onApprove: () => void;
  isApproving: boolean;
}

function ForwardTestTab({ strategy, onApprove, isApproving }: ForwardTestTabProps) {
  const [showApproveModal, setShowApproveModal] = useState(false);
  const [confirmStartPaper, setConfirmStartPaper] = useState(false);
  const startPaper = useStartPaperTrading();

  const handleConfirmStartPaper = async () => {
    try {
      await startPaper.mutateAsync();
      toast.success('Paper trading started for all active strategies');
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'Failed to start paper trading';
      toast.error('Start failed', { description: message });
    } finally {
      setConfirmStartPaper(false);
    }
  };

  // Compute forward test readiness (days, signals, WR deviation)
  const { data: progress, isLoading: isProgressLoading } = useForwardTestProgress(strategy);
  const {
    days_elapsed,
    paper_signal_count,
    live_wr,
    backtest_wr,
    deviation,
    is_ready,
    criteria,
    has_insufficient_data,
  } = progress;

  // Paper signals for the trade log (existing endpoint keeps client UI consistent)
  const { data: paperSignalsData, isLoading: isPaperLoading } = useSignals({
    strategy_id: strategy.id,
    type: 'paper',
    limit: 20,
    sort: 'triggered_at:desc',
  });
  const paperSignals = paperSignalsData?.items || [];

  // Live open paper trades for this strategy (poll every 10s)
  const { data: paperStatus } = usePaperTradingStatus();
  const strategyTrades = (paperStatus?.open_trades ?? []).filter(
    (t: OpenPaperTrade) => t.strategy_id === strategy.id
  );

  // Compute current R for each open trade using last_price (long/short aware)
  const computeCurrentR = (t: OpenPaperTrade): number | null => {
    if (!t.last_price || !t.entry_price || !t.sl_price) return null;
    const slDist = Math.abs(t.entry_price - t.sl_price);
    if (slDist === 0) return null;
    if (t.direction === 'long') return (t.last_price - t.entry_price) / slDist;
    return (t.entry_price - t.last_price) / slDist;
  };

  // State
  const isForwardTesting = strategy.status === StrategyStatus.ForwardTesting;
  const isNotStarted =
    strategy.status === StrategyStatus.HistoricalPassed ||
    strategy.status === StrategyStatus.Draft;

  let statusLabel = 'Not Started';
  let statusColor = 'text-text-secondary bg-bg-elevated border-border-default';
  if (isForwardTesting) {
    if (is_ready) {
      statusLabel = 'Ready to Approve';
      statusColor = 'text-accent-green bg-accent-green/10 border-accent-green/30';
    } else {
      statusLabel = 'In Progress';
      statusColor = 'text-accent-orange bg-accent-orange/10 border-accent-orange/30';
    }
  }

  // Build a "missing" tooltip for the disabled approve button
  const missing: string[] = [];
  if (!criteria.days_met) missing.push(`${MIN_FORWARD_DAYS - Math.floor(days_elapsed)} more days`);
  if (!criteria.signals_met) missing.push(`${MIN_FORWARD_SIGNALS - paper_signal_count} more paper signals`);
  if (!criteria.deviation_met) missing.push(`WR deviation ${(deviation * 100).toFixed(0)}% (max ${MAX_WR_DEVIATION * 100}%)`);
  const missingTooltip = missing.length > 0 ? `Still needs: ${missing.join(', ')}` : '';

  // Pull profit factor + r_capture from the stats response via a second hook
  const { profit_factor: paperProfitFactor, r_capture_rate: paperRCapture } =
    useForwardTestStats(strategy.id);

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* ─── FORWARD TESTING STATUS CARD ─────────────────────────────────────── */}
      <div className="p-6 rounded-2xl border border-border-default bg-bg-surface space-y-5">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-text-primary flex items-center gap-2">
            <FlaskConical className="w-5 h-5 text-purple-400" />
            Forward Testing Status
          </h3>
          <Badge
            variant="outline"
            className={`text-xs font-bold px-3 py-1 rounded-full border ${statusColor}`}
          >
            {statusLabel}
          </Badge>
        </div>

        {isNotStarted && (
          <div className="p-4 rounded-xl bg-bg-elevated border border-border-default text-center text-sm text-text-secondary">
            Forward testing has not started. Transition this strategy to{' '}
            <strong className="text-purple-400">Forward Testing</strong> to begin.
          </div>
        )}

        {(isForwardTesting || is_ready) && (
          <div className="space-y-5">
            {/* Progress checklist */}
            <div className="space-y-3">
              <ProgressRow
                label="Days elapsed"
                valueText={`${Math.floor(days_elapsed)} / ${MIN_FORWARD_DAYS} minimum`}
                met={criteria.days_met}
                value={days_elapsed}
                max={MIN_FORWARD_DAYS}
              />
              <ProgressRow
                label="Paper signals"
                valueText={`${paper_signal_count} / ${MIN_FORWARD_SIGNALS} minimum`}
                met={criteria.signals_met}
                value={paper_signal_count}
                max={MIN_FORWARD_SIGNALS}
              />
              <DeviationRow
                deviation={deviation}
                backtestWR={backtest_wr}
                maxDeviation={MAX_WR_DEVIATION}
              />
            </div>

            {/* Key metrics */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <KeyMetric
                label="Paper Win Rate"
                value={formatPct(live_wr)}
                insufficient={has_insufficient_data}
                icon={<TrendingUp className="w-3.5 h-3.5" />}
              />
              <KeyMetric
                label="Paper Profit Factor"
                value={paperProfitFactor !== null ? paperProfitFactor.toFixed(2) : '--'}
                insufficient={has_insufficient_data}
                icon={<BarChart3 className="w-3.5 h-3.5" />}
              />
              <KeyMetric
                label="Deviation vs Backtest"
                value={`${(deviation * 100).toFixed(0)}%`}
                subtext={`Backtest ${formatPct(backtest_wr)}`}
                insufficient={has_insufficient_data}
                accent={deviation > MAX_WR_DEVIATION ? 'orange' : 'green'}
                icon={<LineChart className="w-3.5 h-3.5" />}
              />
              <KeyMetric
                label="R-Capture Rate"
                value={paperRCapture !== null ? formatPct(paperRCapture) : '--'}
                insufficient={has_insufficient_data}
                icon={<Activity className="w-3.5 h-3.5" />}
              />
            </div>

            {/* Approve button (visible always in ForwardTesting, disabled until ready) */}
            {isForwardTesting && (
              <span title={is_ready ? '' : missingTooltip} className="block w-full">
                <Button
                  onClick={() => setShowApproveModal(true)}
                  disabled={!is_ready || isApproving}
                  className="w-full bg-accent-green hover:bg-accent-green/90 text-bg-base font-bold flex items-center justify-center gap-2 py-3 shadow-md shadow-accent-green/20 disabled:bg-bg-elevated disabled:text-text-secondary disabled:shadow-none"
                >
                  <CheckCircle2 className="w-5 h-5" />
                  {is_approving_text(isApproving)}
                </Button>
              </span>
            )}
          </div>
        )}
      </div>

      {/* ─── LIVE OPEN TRADES ─────────────────────────────────────────────────── */}
      <div className="p-6 rounded-2xl border border-border-default bg-bg-surface space-y-4">
        <h3 className="text-base font-bold text-text-primary flex items-center gap-2 border-b border-border-default pb-3">
          <Activity className="w-5 h-5 text-accent-green" />
          Live Open Paper Trades
        </h3>

        {strategyTrades.length === 0 ? (
          <div className="text-center py-8 text-sm text-text-secondary">
            No open paper trades right now.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {strategyTrades.map((t) => {
              const r = computeCurrentR(t);
              return (
                <div
                  key={`${t.pair}-${t.signal_id}`}
                  className="p-4 rounded-xl bg-bg-elevated border border-border-default space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-text-primary">{t.pair}</span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                        t.direction === 'long'
                          ? 'bg-accent-green/15 text-accent-green'
                          : 'bg-rose-500/15 text-rose-400'
                      }`}
                    >
                      {t.direction}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <span className="text-text-secondary/70 block">Entry</span>
                      <span className="font-mono text-text-primary">{t.entry_price}</span>
                    </div>
                    <div>
                      <span className="text-text-secondary/70 block">SL</span>
                      <span className="font-mono text-rose-400">{t.sl_price}</span>
                    </div>
                    <div>
                      <span className="text-text-secondary/70 block">TP</span>
                      <span className="font-mono text-accent-green">{t.tp_price}</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-xs pt-1 border-t border-border-default/40">
                    <span className="text-text-secondary">
                      Current R:{' '}
                      <span
                        className={`font-mono font-bold ${
                          (r ?? 0) >= 0 ? 'text-accent-green' : 'text-rose-400'
                        }`}
                      >
                        {r !== null ? `${r >= 0 ? '+' : ''}${r.toFixed(2)}R` : '—'}
                      </span>
                    </span>
                    <span className="text-text-secondary">
                      Max Fav: <span className="font-mono font-bold text-accent-green">+{t.max_favorable_r.toFixed(2)}R</span>
                    </span>
                  </div>
                  <div className="text-[10px] text-text-secondary/70">
                    Open {formatDistanceToNow(new Date(t.opened_at), { addSuffix: true })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ─── PAPER TRADE LOG ──────────────────────────────────────────────────── */}
      <div className="p-6 rounded-2xl border border-border-default bg-bg-surface space-y-4">
        <h3 className="text-base font-bold text-text-primary flex items-center gap-2 border-b border-border-default pb-3">
          <LayersIcon className="w-5 h-5 text-purple-400" />
          Paper Trade Log (Last 20)
        </h3>

        {isPaperLoading ? (
          <div className="space-y-3">
            {[...Array(4)].map((_, i) => (
              <Skeleton key={i} className="h-10 w-full bg-bg-elevated" />
            ))}
          </div>
        ) : paperSignals.length === 0 ? (
          <div className="text-center py-10 text-sm text-text-secondary">
            No paper signals recorded yet for this strategy.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent border-b border-border-default">
                  <TableHead className="text-text-secondary text-xs font-semibold px-3 py-2">Time</TableHead>
                  <TableHead className="text-text-secondary text-xs font-semibold px-3 py-2">Pair</TableHead>
                  <TableHead className="text-text-secondary text-xs font-semibold px-3 py-2">Dir</TableHead>
                  <TableHead className="text-text-secondary text-xs font-semibold px-3 py-2 text-right">Planned RR</TableHead>
                  <TableHead className="text-text-secondary text-xs font-semibold px-3 py-2 text-right">Actual RR</TableHead>
                  <TableHead className="text-text-secondary text-xs font-semibold px-3 py-2">Outcome</TableHead>
                  <TableHead className="text-text-secondary text-xs font-semibold px-3 py-2">Session</TableHead>
                  <TableHead className="text-text-secondary text-xs font-semibold px-3 py-2">HTF Bias</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paperSignals.map((sig) => (
                  <TableRow key={sig.id} className="border-b border-border-default hover:bg-bg-elevated/30 transition-colors">
                    <TableCell className="px-3 py-2 text-[11px] text-text-secondary whitespace-nowrap">
                      {formatDistanceToNow(new Date(sig.triggered_at), { addSuffix: true })}
                    </TableCell>
                    <TableCell className="px-3 py-2 font-bold text-text-primary text-sm">{sig.pair}</TableCell>
                    <TableCell className="px-3 py-2">
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded uppercase ${
                          sig.direction === 'long'
                            ? 'bg-accent-green/15 text-accent-green'
                            : 'bg-rose-500/15 text-rose-400'
                        }`}
                      >
                        {sig.direction}
                      </span>
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono text-xs text-text-primary">
                      {Number(sig.planned_rr).toFixed(1)}R
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono text-xs text-text-primary">
                      {sig.actual_rr != null ? `${Number(sig.actual_rr).toFixed(1)}R` : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-2">
                      {sig.outcome ? (
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded capitalize ${
                            sig.outcome === 'win'
                              ? 'bg-accent-green/15 text-accent-green'
                              : sig.outcome === 'loss'
                              ? 'bg-rose-500/15 text-rose-400'
                              : 'bg-bg-elevated text-text-secondary'
                          }`}
                        >
                          {sig.outcome}
                        </span>
                      ) : (
                        <span className="text-text-secondary/50">—</span>
                      )}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-[11px] text-text-secondary">
                      {sig.session || '—'}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-[11px] text-text-secondary">
                      {sig.htf_bias || '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        <div className="pt-2 border-t border-border-default">
          <Link
            href={`/signals?type=paper&strategy_id=${strategy.id}`}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent-blue hover:text-accent-blue/80 transition-colors"
          >
            View all paper trades <ArrowRight className="w-3 h-3" />
          </Link>
        </div>
      </div>

      {/* ─── START PAPER TRADING (forward_testing only) ───────────────────────── */}
      {isForwardTesting && (
        <div className="p-6 rounded-2xl border border-border-default bg-bg-surface space-y-3">
          <h3 className="text-base font-bold text-text-primary flex items-center gap-2 border-b border-border-default pb-3">
            <FlaskConical className="w-5 h-5 text-accent-green" />
            Paper Trading Engine
          </h3>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-xs text-text-secondary max-w-2xl">
              The paper trading engine streams live market data and auto-manages paper
              trades across <strong>all</strong> ForwardTesting and Active strategies.
              It runs as a single shared instance — starting it here will also start
              paper trading for any other eligible strategies.
            </p>
            <Button
              size="sm"
              onClick={() => setConfirmStartPaper(true)}
              disabled={startPaper.isPending}
              className="bg-accent-green hover:bg-accent-green/90 text-bg-base font-bold text-xs whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 mr-1.5" />
              {startPaper.isPending ? 'Starting...' : 'Start Paper Trading for this Strategy'}
            </Button>
          </div>
        </div>
      )}

      {/* Confirm start-paper-trading modal */}
      <Dialog open={confirmStartPaper} onOpenChange={setConfirmStartPaper}>
        <DialogContent className="bg-bg-surface border-border-default text-text-primary sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <FlaskConical className="w-5 h-5 text-accent-green" />
              Start Paper Trading
            </DialogTitle>
            <DialogDescription className="text-text-secondary text-xs">
              This starts the Binance and OANDA paper trading streams for{' '}
              <strong>all</strong> ForwardTesting and Active strategies, not only this
              one. You can stop them later from the Overview page.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-start gap-2 p-3 rounded-lg bg-accent-yellow/5 border border-accent-yellow/20">
            <AlertTriangle className="w-4 h-4 text-accent-yellow flex-shrink-0 mt-0.5" />
            <span className="text-xs text-text-secondary">
              Streams run continuously and consume exchange rate limits. Stop from
              Overview when you no longer need live paper data.
            </span>
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setConfirmStartPaper(false)}
              className="border-border-default text-text-primary hover:bg-bg-elevated"
            >
              Cancel
            </Button>
            <Button
              onClick={handleConfirmStartPaper}
              disabled={startPaper.isPending}
              className="bg-accent-green hover:bg-accent-green/90 text-bg-base font-bold"
            >
              {startPaper.isPending ? 'Starting...' : 'Start Trading'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── CHART LINKS ──────────────────────────────────────────────────────── */}
      {strategy.supported_pairs.length > 0 && (
        <div className="p-6 rounded-2xl border border-border-default bg-bg-surface space-y-3">
          <h3 className="text-base font-bold text-text-primary flex items-center gap-2 border-b border-border-default pb-3">
            <LineChart className="w-5 h-5 text-accent-blue" />
            Quick Chart Links
          </h3>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
            {strategy.supported_pairs.map((p) => (
              <Link
                key={p}
                href={`/charts?symbol=${encodeURIComponent(p)}&tf=1h&type=paper&signals=on`}
                className="flex items-center justify-between p-2.5 rounded-lg bg-bg-elevated border border-border-default hover:border-accent-blue/40 transition-colors group"
              >
                <span className="font-mono text-sm font-bold text-text-primary">{p}</span>
                <ExternalLink className="w-3.5 h-3.5 text-text-secondary group-hover:text-accent-blue" />
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* ─── APPROVE CONFIRMATION MODAL ───────────────────────────────────────── */}
      <Dialog open={showApproveModal} onOpenChange={setShowApproveModal}>
        <DialogContent className="bg-bg-surface border-border-default text-text-primary sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-accent-green" />
              Approve Strategy for Live Trading
            </DialogTitle>
            <DialogDescription className="text-text-secondary text-xs">
              All minimum criteria have been met. Confirm to transition this strategy to Live Approved.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <ChecklistRow
              met
              label={`Days elapsed: ${Math.floor(days_elapsed)} ≥ ${MIN_FORWARD_DAYS}`}
            />
            <ChecklistRow
              met
              label={`Paper signals: ${paper_signal_count} ≥ ${MIN_FORWARD_SIGNALS}`}
            />
            <ChecklistRow
              met
              label={`WR deviation: ${(deviation * 100).toFixed(0)}% within ${MAX_WR_DEVIATION * 100}% threshold`}
            />
            <div className="flex items-start gap-2 p-3 rounded-lg bg-accent-yellow/5 border border-accent-yellow/20 mt-2">
              <AlertTriangle className="w-4 h-4 text-accent-yellow flex-shrink-0 mt-0.5" />
              <span className="text-xs text-text-secondary">
                Live trading uses real capital. Ensure your risk management is set.
              </span>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setShowApproveModal(false)}
              className="border-border-default text-text-primary hover:bg-bg-elevated"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                setShowApproveModal(false);
                onApprove();
              }}
              disabled={isApproving}
              className="bg-accent-green hover:bg-accent-green/90 text-bg-base font-bold"
            >
              {isApproving ? 'Approving...' : 'Confirm Approval'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Loading hint while data is being fetched */}
      {isProgressLoading && !isForwardTesting && (
        <div className="text-center text-xs text-text-secondary">Loading forward test data...</div>
      )}
    </div>
  );
}

function is_approving_text(b: boolean) {
  return b ? 'Approving...' : 'Approve for Live Trading';
}

function ProgressRow({
  label,
  valueText,
  met,
  value,
  max,
}: {
  label: string;
  valueText: string;
  met: boolean;
  value: number;
  max: number;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-text-secondary font-medium flex items-center gap-1.5">
          {met ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-accent-green" />
          ) : (
            <XCircle className="w-3.5 h-3.5 text-text-secondary/60" />
          )}
          {label}
        </span>
        <span className={`font-mono font-bold ${met ? 'text-accent-green' : 'text-accent-orange'}`}>
          {valueText}
        </span>
      </div>
      <ProgressBar value={value} max={max} color={met ? 'bg-accent-green' : 'bg-accent-orange'} />
    </div>
  );
}

function DeviationRow({
  deviation,
  backtestWR,
  maxDeviation,
}: {
  deviation: number;
  backtestWR: number;
  maxDeviation: number;
}) {
  const withinThreshold = deviation <= maxDeviation;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-text-secondary font-medium flex items-center gap-1.5">
          {withinThreshold ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-accent-green" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 text-accent-orange" />
          )}
          WR deviation
        </span>
        <span
          className={`font-mono font-bold ${withinThreshold ? 'text-accent-green' : 'text-accent-orange'}`}
        >
          {(deviation * 100).toFixed(0)}% vs backtest {(backtestWR * 100).toFixed(0)}%
        </span>
      </div>
      <div
        className={`text-[10px] ${withinThreshold ? 'text-accent-green' : 'text-accent-orange'}`}
      >
        {withinThreshold
          ? `Within ${maxDeviation * 100}% threshold`
          : `⚠ Exceeds ${maxDeviation * 100}% threshold`}
      </div>
    </div>
  );
}

function KeyMetric({
  label,
  value,
  subtext,
  insufficient,
  accent,
  icon,
}: {
  label: string;
  value: string;
  subtext?: string;
  insufficient: boolean;
  accent?: 'green' | 'orange';
  icon?: React.ReactNode;
}) {
  const accentClass =
    accent === 'orange' ? 'text-accent-orange' : accent === 'green' ? 'text-accent-green' : 'text-text-primary';
  return (
    <div className="p-3 rounded-xl bg-bg-elevated border border-border-default space-y-1">
      <div className="flex items-center gap-1.5 text-[10px] text-text-secondary font-bold uppercase tracking-wider">
        {icon}
        {label}
      </div>
      <div className={`text-xl font-black font-mono ${insufficient ? 'text-text-secondary/50' : accentClass}`}>
        {insufficient ? '—' : value}
      </div>
      {subtext && !insufficient && (
        <div className="text-[10px] text-text-secondary/80">{subtext}</div>
      )}
      {insufficient && (
        <div className="text-[9px] text-text-secondary/60 italic">insufficient data</div>
      )}
    </div>
  );
}

function ChecklistRow({ label }: { met: boolean; label: string }) {
  return (
    <div className="flex items-center gap-2 p-3 rounded-lg bg-accent-green/5 border border-accent-green/20">
      <CheckCircle2 className="w-4 h-4 text-accent-green flex-shrink-0" />
      <span className="text-sm text-text-primary font-medium">{label}</span>
    </div>
  );
}

/**
 * Pulls profit_factor + r_capture_rate from the stats endpoint so we can
 * show the two extra key-metric cards without a second API surface.
 */
function useForwardTestStats(strategyId: string): {
  profit_factor: number | null;
  r_capture_rate: number | null;
} {
  // Re-uses the same query as useForwardTestProgress via React Query's
  // shared cache — both hooks read with the same query key shape.
  const { data } = useQuery<StatsResponse, ApiError>({
    queryKey: ['signals', 'stats', { strategy_id: strategyId, type: 'paper' }],
    queryFn: () =>
      get<StatsResponse>('/signals/stats', { strategy_id: strategyId, type: 'paper' }),
    enabled: !!strategyId,
  });
  return data?.summary
    ? {
        profit_factor: data.summary.profit_factor ?? null,
        r_capture_rate: data.summary.r_capture_rate ?? null,
      }
    : { profit_factor: null, r_capture_rate: null };
}

// ─── Status Lifecycle Flow Diagram ────────────────────────────────────────────
function LifecycleFlow({ current, validNext, onSelect }: {
  current: StrategyStatus;
  validNext: StrategyStatus[];
  onSelect: (s: StrategyStatus) => void;
}) {
  return (
    <div className="space-y-4">
      {/* Main flow */}
      <div className="flex items-center gap-1 flex-wrap">
        {LIFECYCLE_STEPS.map((step, idx) => {
          const isCurrent = step === current;
          const isNext = validNext.includes(step);
          const isPast = LIFECYCLE_STEPS.indexOf(current) > idx;
          return (
            <React.Fragment key={step}>
              <button
                type="button"
                disabled={!isNext}
                onClick={() => isNext && onSelect(step)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                  isCurrent
                    ? `${getStatusBadgeStyles(step)} ring-2 ring-offset-1 ring-offset-bg-surface scale-105`
                    : isNext
                    ? 'border-accent-blue/40 bg-accent-blue/10 text-accent-blue hover:bg-accent-blue/20 cursor-pointer'
                    : isPast
                    ? 'border-border-default/30 bg-bg-elevated/30 text-text-secondary/40 cursor-default'
                    : 'border-border-default bg-bg-elevated text-text-secondary/60 cursor-default'
                }`}
              >
                {step}
                {isCurrent && <span className="ml-1 text-[9px] opacity-70">(current)</span>}
              </button>
              {idx < LIFECYCLE_STEPS.length - 1 && (
                <ArrowRight className="w-3.5 h-3.5 text-text-secondary/40 flex-shrink-0" />
              )}
            </React.Fragment>
          );
        })}
      </div>
      {/* Side statuses */}
      <div className="flex items-center gap-2 flex-wrap pt-1 border-t border-border-default/30">
        <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider">Side states:</span>
        {SIDE_STATUSES.map((step) => {
          const isCurrent = step === current;
          const isNext = validNext.includes(step);
          return (
            <button
              key={step}
              type="button"
              disabled={!isNext}
              onClick={() => isNext && onSelect(step)}
              className={`px-3 py-1 rounded-lg text-xs font-bold border transition-all ${
                isCurrent
                  ? `${getStatusBadgeStyles(step)} ring-2 ring-offset-1 ring-offset-bg-surface`
                  : isNext
                  ? 'border-accent-yellow/40 bg-accent-yellow/10 text-accent-yellow hover:bg-accent-yellow/20 cursor-pointer'
                  : 'border-border-default/30 bg-bg-elevated/30 text-text-secondary/40 cursor-default'
              }`}
            >
              {step}
              {isCurrent && <span className="ml-1 text-[9px] opacity-70">(current)</span>}
            </button>
          );
        })}
      </div>
      {validNext.length > 0 && (
        <p className="text-[10px] text-text-secondary/60 italic">Click a highlighted status to transition to it.</p>
      )}
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function StrategyDetailPage() {
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const id = params.id as string;

  const initialTab = searchParams.get('tab') || 'overview';
  const [activeTab, setActiveTab] = useState(initialTab);
  const handleTabChange = (tab: string) => {
    setActiveTab(tab);
    // Reflect the active tab in the URL so deep links stay shareable
    const next = new URLSearchParams(Array.from(searchParams.entries()));
    if (tab === 'overview') next.delete('tab');
    else next.set('tab', tab);
    const qs = next.toString();
    router.replace(qs ? `?${qs}` : `?`, { scroll: false });
  };
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isStatusOpen, setIsStatusOpen] = useState(false);
  const [isRulesOpen, setIsRulesOpen] = useState(false);
  const [selectedOldVersion, setSelectedOldVersion] = useState<Strategy | null>(null);
  const [pendingStatus, setPendingStatus] = useState<StrategyStatus | null>(null);
  const [statusNotes, setStatusNotes] = useState('');
  const [confirmStatusOpen, setConfirmStatusOpen] = useState(false);

  const { data: strategy, isLoading, isError, refetch: refetchStrategy } = useStrategy(id);
  const { data: health, refetch: refetchHealth } = useStrategyHealth(id);
  const { data: healthHistory, isLoading: isHistoryLoading, refetch: refetchHistory } = useStrategyHealthHistory(id);
  const { data: signalsData, isLoading: isSignalsLoading } = useStrategySignals(id);
  const { data: versions, isLoading: isVersionsLoading, refetch: refetchVersions } = useStrategyVersions(id);
  const { data: insights, isLoading: isInsightsLoading, refetch: refetchInsights } = useStrategyInsights(id);

  const transitionMutation = useTransitionStrategyStatus(id);
  const recalcMutation = useRecalcStrategyHealth(id);
  const generateInsightsMutation = useGenerateInsights(id);
  const dismissInsightMutation = useDismissInsight();
  const dismissAllMutation = useDismissAllInsights(id);

  const unreadInsightsCount = insights?.filter((i) => !i.is_dismissed).length ?? 0;
  const criticalInsightsCount = insights?.filter((i) => !i.is_dismissed && i.severity === 'critical').length ?? 0;

  if (isLoading) {
    return (
      <div className="space-y-6 animate-pulse">
        <Skeleton className="h-6 w-24 bg-bg-elevated" />
        <Skeleton className="h-10 w-64 bg-bg-elevated" />
        <Skeleton className="h-12 w-full bg-bg-elevated" />
        <Skeleton className="h-64 w-full bg-bg-elevated" />
      </div>
    );
  }

  if (isError || !strategy) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-center min-h-[400px]">
        <ShieldAlert className="w-14 h-14 text-accent-orange mb-4" />
        <h3 className="text-xl font-bold text-text-primary">Strategy not found</h3>
        <p className="text-sm text-text-secondary max-w-sm mt-1 mb-6">
          The strategy you are looking for does not exist or has been deleted.
        </p>
        <Link href="/strategies">
          <Button className="bg-accent-blue text-bg-base font-semibold">Back to Strategies</Button>
        </Link>
      </div>
    );
  }

  const validNextStatuses = VALID_STRATEGY_TRANSITIONS[strategy.status] || [];
  const isDegrading = strategy.status === StrategyStatus.Degrading || !!health?.is_degrading;

  const handleRecalcHealth = async () => {
    try {
      await recalcMutation.mutateAsync();
      toast.success('Health recalculation queued. Results will update shortly.');
      setTimeout(() => { refetchHealth(); refetchHistory(); }, 3000);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to trigger health recalculation');
    }
  };

  const handleSelectStatus = (status: StrategyStatus) => {
    setPendingStatus(status);
    setStatusNotes('');
    setConfirmStatusOpen(true);
  };

  const handleConfirmTransition = async () => {
    if (!pendingStatus) return;
    try {
      await transitionMutation.mutateAsync({ new_status: pendingStatus, notes: statusNotes || undefined });
      toast.success(`Strategy transitioned to ${pendingStatus}`);
      setConfirmStatusOpen(false);
      setIsStatusOpen(false);
      setPendingStatus(null);
      setStatusNotes('');
      refetchStrategy();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to transition status');
    }
  };

  const handleApproveForLive = async () => {
    try {
      await transitionMutation.mutateAsync({
        new_status: StrategyStatus.LiveApproved,
        notes: 'Forward test passed',
      });
      toast.success(`Strategy approved for live trading`);
      refetchStrategy();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to approve strategy');
    }
  };

  return (
    <div className="space-y-6">
      {/* BACK */}
      <Link href="/strategies" className="inline-flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary transition-colors">
        <ArrowLeft className="w-3.5 h-3.5" /> Back to Strategies
      </Link>

      {/* HEADER */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-6 border-b border-border-default pb-6">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-extrabold tracking-tight text-text-primary flex items-center gap-2">
              <Cpu className="w-8 h-8 text-accent-blue" />
              {strategy.name}
            </h1>
            <Badge variant="outline" className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded ${getStatusBadgeStyles(strategy.status)}`}>
              {strategy.status}
            </Badge>
            <Badge variant="secondary" className="text-[10px] font-mono bg-bg-elevated text-accent-blue border-transparent py-0.5 px-2">
              Version {strategy.version}
            </Badge>
          </div>
          <p className="text-sm text-text-secondary max-w-3xl">{strategy.description || 'No description provided.'}</p>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {strategy.asset_classes.map((ac) => (
              <Badge key={ac} variant="secondary" className="text-[10px] font-semibold bg-bg-surface text-text-secondary border-border-default capitalize py-0.5 px-2">{ac}</Badge>
            ))}
            {strategy.sessions.map((s) => (
              <Badge key={s} variant="secondary" className="text-[10px] font-medium bg-bg-elevated text-accent-green border-transparent py-0.5 px-2">{s} Session</Badge>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" className="border-border-default text-text-primary hover:bg-bg-elevated font-semibold flex items-center gap-1.5"
            onClick={() => router.push(`/backtesting?strategy_id=${strategy.id}`)}>
            <Play className="w-3.5 h-3.5 text-accent-green" /> Run Backtest
          </Button>
          <Button variant="outline" className="border-border-default text-text-primary hover:bg-bg-elevated font-semibold flex items-center gap-1.5"
            onClick={() => setIsEditOpen(true)}>
            <Edit className="w-3.5 h-3.5 text-accent-blue" /> Edit Strategy
          </Button>
          <Button className="bg-bg-elevated text-text-primary border border-border-default hover:bg-bg-base/70 font-semibold flex items-center gap-1.5"
            onClick={() => setIsStatusOpen(true)}>
            <Sliders className="w-3.5 h-3.5 text-accent-yellow" /> Change Status
          </Button>
        </div>
      </div>

      {/* TABS */}
      <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-6">
        <TabsList className="bg-bg-surface border border-border-default p-1 rounded-lg flex-wrap h-auto gap-1">
          {[
            { value: 'overview', label: 'Overview' },
            { value: 'forward-test', label: 'Forward Test', icon: <FlaskConical className="w-3.5 h-3.5" /> },
            { value: 'signals', label: 'Signals' },
            { value: 'history', label: 'Health History' },
            { value: 'insights', label: 'AI Insights', badge: unreadInsightsCount > 0 ? unreadInsightsCount : undefined, badgeCritical: criticalInsightsCount > 0 },
          ].map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}
              className="text-sm font-semibold px-4 py-2 rounded-md data-[state=active]:bg-bg-elevated data-[state=active]:text-accent-blue flex items-center gap-1.5">
              {tab.icon}
              {tab.label}
              {tab.badge !== undefined && (
                <span className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold ${tab.badgeCritical ? 'bg-rose-500 text-white' : 'bg-accent-orange text-white'}`}>
                  {tab.badge}
                </span>
              )}
            </TabsTrigger>
          ))}
        </TabsList>

        {/* OVERVIEW TAB */}
        <TabsContent value="overview" className="space-y-6 focus:outline-none animate-in fade-in duration-200">
          {isDegrading && (
            <div className="flex items-center gap-3 p-4 rounded-xl bg-accent-orange/10 border border-accent-orange/30 text-accent-orange">
              <ShieldAlert className="w-5 h-5 flex-shrink-0" />
              <span className="text-sm font-semibold">Strategy is degrading — Health metrics below acceptable thresholds</span>
            </div>
          )}

          {/* Core Metrics */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            <div className={`p-6 rounded-2xl border flex flex-col justify-between ${isDegrading ? 'bg-accent-orange/5 border-accent-orange/30' : 'bg-accent-blue/5 border-accent-blue/20'}`}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-text-secondary uppercase tracking-wider">Health Score</span>
                <Button size="sm" variant="ghost" onClick={handleRecalcHealth} disabled={recalcMutation.isPending} className="h-8 text-xs text-accent-blue hover:bg-bg-elevated/40">
                  <RefreshCw className={`w-3.5 h-3.5 mr-1 ${recalcMutation.isPending ? 'animate-spin' : ''}`} />Recalc
                </Button>
              </div>
              <div className="py-4">
                <span className={`text-5xl font-extrabold tracking-tighter ${(health?.health_score ?? 0) > 70 && !isDegrading ? 'text-accent-green' : (health?.health_score ?? 0) >= 50 ? 'text-accent-yellow' : 'text-accent-orange'}`}>
                  {health?.health_score ? Math.round(health.health_score) : '--'}<span className="text-2xl font-semibold opacity-60">%</span>
                </span>
              </div>
              <p className="text-xs text-text-secondary">Based on {health?.total_signals || 0} trades</p>
            </div>
            {[
              { label: 'Win Rate', val: formatPct(health?.win_rate), sub: `Target: ${Math.round(strategy.min_winrate * 100)}%` },
              { label: 'Profit Factor', val: formatDec(health?.profit_factor), sub: `Target: ${strategy.min_profit_factor}` },
              { label: 'Max Drawdown', val: formatPct(health?.max_drawdown), sub: `Limit: ${Math.round(strategy.max_drawdown * 100)}%` },
            ].map((m) => (
              <div key={m.label} className="p-6 rounded-2xl border border-border-default bg-bg-surface space-y-1.5">
                <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block">{m.label}</span>
                <span className="text-3xl font-bold tracking-tight text-text-primary block font-mono">{m.val}</span>
                <span className="text-[10px] text-text-secondary">{m.sub}</span>
              </div>
            ))}
          </div>

          {/* R-Factor Row */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              { label: 'Avg Planned RR', val: `${formatDec(health?.avg_planned_rr)}R`, sub: `Target: ${strategy.preferred_rr}R` },
              { label: 'Avg Actual RR', val: `${formatDec(health?.avg_actual_rr)}R`, sub: 'Captured from planned' },
              { label: 'R-Capture Rate', val: formatPct(health?.r_capture_rate), sub: `Target: ${Math.round(strategy.r_capture_threshold * 100)}%`, highlight: true },
            ].map((m) => (
              <div key={m.label} className={`p-6 rounded-2xl border space-y-1.5 ${m.highlight ? ((health?.r_capture_rate ?? 0) > 0.65 ? 'bg-accent-green/5 border-accent-green/30' : (health?.r_capture_rate ?? 0) >= 0.5 ? 'bg-accent-yellow/5 border-accent-yellow/30' : 'bg-accent-orange/5 border-accent-orange/30') : 'bg-bg-surface border-border-default'}`}>
                <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block">{m.label}</span>
                <span className="text-3xl font-bold tracking-tight text-text-primary block font-mono">{m.val}</span>
                <span className="text-[10px] text-text-secondary">{m.sub}</span>
              </div>
            ))}
          </div>

          {/* Behavior Metrics */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              { label: 'Early Exit Accuracy', val: formatPct(health?.early_exit_accuracy), sub: `Count: ${health?.early_exit_count || 0} exits` },
              { label: 'Skip Accuracy', val: formatPct(health?.skip_accuracy), sub: `Count: ${health?.skip_count || 0} skips` },
              { label: 'Expiry Miss Rate', val: health?.expired_tp_hit_rate !== undefined ? formatPct(1 - health.expired_tp_hit_rate) : '--%', sub: `Count: ${health?.expired_count || 0} expired` },
            ].map((m) => (
              <div key={m.label} className="p-6 rounded-2xl border border-border-default bg-bg-surface space-y-1.5">
                <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block">{m.label}</span>
                <span className="text-3xl font-bold tracking-tight text-text-primary block font-mono">{m.val}</span>
                <span className="text-[10px] text-text-secondary">{m.sub}</span>
              </div>
            ))}
          </div>

          {/* Additional Metrics */}
          <div className="p-6 rounded-2xl border border-border-default bg-bg-surface space-y-4">
            <h3 className="text-base font-bold text-text-primary flex items-center gap-2 border-b border-border-default pb-3">
              <TrendingUp className="w-5 h-5 text-accent-blue" />
              Additional Metrics
            </h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {[
                { label: 'Backtest WR', val: formatPct(health?.backtest_wr) },
                { label: 'Live WR', val: formatPct(health?.live_wr) },
                { label: 'Deviation', val: formatPct(health?.deviation) },
                { label: 'Missed R/Trade', val: `${formatDec(health?.missed_r_per_trade)}R` },
                { label: 'Avg Max Favorable R', val: `${formatDec(health?.avg_max_favorable_r)}R` },
                { label: 'Avg RR', val: `${formatDec(health?.avg_rr)}R` },
              ].map((m) => (
                <div key={m.label} className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-text-secondary">{m.label}</span>
                  <span className="text-sm font-mono font-bold text-text-primary">{m.val}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Config Summary */}
          <div className="p-6 rounded-2xl border border-border-default bg-bg-surface space-y-4">
            <h3 className="text-base font-bold text-text-primary flex items-center gap-2 border-b border-border-default pb-3">
              <Sliders className="w-5 h-5 text-accent-blue" />
              Strategy Configuration
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              <div className="space-y-1">
                <span className="text-xs text-text-secondary font-semibold">Supported Pairs</span>
                <div className="flex flex-wrap gap-1 mt-1">
                  {strategy.supported_pairs.map((p) => (
                    <Badge key={p} variant="outline" className="text-[10px] font-semibold border-border-default bg-bg-elevated/40 text-text-primary">{p}</Badge>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <span className="text-xs text-text-secondary font-semibold">Risk Parameters</span>
                <div className="text-sm font-medium space-y-0.5 text-text-primary mt-1">
                  <p>Min RR: <strong className="font-mono">{strategy.min_rr_to_generate}R</strong></p>
                  <p>Preferred RR: <strong className="font-mono">{strategy.preferred_rr}R</strong></p>
                </div>
              </div>
              <div className="space-y-1">
                <span className="text-xs text-text-secondary font-semibold">Signal Timers</span>
                <div className="text-sm font-medium space-y-0.5 text-text-primary mt-1">
                  <p>Expiry: <strong className="font-mono">{strategy.signal_expiry_minutes} mins</strong></p>
                  <p>Early Exits: <strong className={strategy.early_exit_allowed ? 'text-accent-green' : 'text-text-secondary'}>{strategy.early_exit_allowed ? 'Allowed' : 'Disabled'}</strong></p>
                </div>
              </div>
              <div className="space-y-1">
                <span className="text-xs text-text-secondary font-semibold">Min Thresholds</span>
                <div className="text-sm font-medium space-y-0.5 text-text-primary mt-1">
                  <p>Win Rate: <strong className="font-mono">{Math.round(strategy.min_winrate * 100)}%</strong></p>
                  <p>Max Drawdown: <strong className="font-mono text-accent-orange">{Math.round(strategy.max_drawdown * 100)}%</strong></p>
                </div>
              </div>
            </div>
          </div>
        </TabsContent>

        {/* FORWARD TEST TAB */}
        <TabsContent value="forward-test" className="focus:outline-none">
          <ForwardTestTab
            strategy={strategy}
            onApprove={handleApproveForLive}
            isApproving={transitionMutation.isPending}
          />
        </TabsContent>

        {/* SIGNALS TAB */}
        <TabsContent value="signals" className="space-y-6 focus:outline-none animate-in fade-in duration-200">
          <div className="p-6 rounded-2xl border border-border-default bg-bg-surface">
            <h3 className="text-base font-bold text-text-primary flex items-center gap-2 border-b border-border-default pb-3 mb-4">
              <Activity className="w-5 h-5 text-accent-blue" />
              Last 20 Signals
            </h3>
            {isSignalsLoading ? (
              <div className="space-y-4">{[...Array(4)].map((_, i) => <Skeleton key={i} className="h-12 w-full bg-bg-elevated" />)}</div>
            ) : !signalsData?.items || signalsData.items.length === 0 ? (
              <div className="text-center py-12"><p className="text-sm text-text-secondary">No signals recorded for this strategy yet.</p></div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent border-b border-border-default">
                      {['Asset', 'Type', 'Entry', 'SL', 'TP', 'Planned RR', 'Triggered', 'Status'].map((h) => (
                        <TableHead key={h} className="text-text-secondary text-xs font-semibold px-4 py-3">{h}</TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {signalsData.items.map((signal) => (
                      <TableRow key={signal.id} className="cursor-pointer border-b border-border-default hover:bg-bg-elevated/40"
                        onClick={() => router.push(`/signals/${signal.id}`)}>
                        <TableCell className="px-4 py-3.5 font-bold text-text-primary text-sm">{signal.pair}</TableCell>
                        <TableCell className="px-4 py-3.5">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${signal.type === 'live' ? 'bg-accent-green/10 text-accent-green' : signal.type === 'paper' ? 'bg-accent-blue/10 text-accent-blue' : 'bg-bg-elevated text-text-secondary'}`}>{signal.type}</span>
                        </TableCell>
                        <TableCell className="px-4 py-3.5 text-right font-mono text-sm text-text-primary">{signal.entry_price}</TableCell>
                        <TableCell className="px-4 py-3.5 text-right font-mono text-sm text-text-secondary">{signal.sl_price}</TableCell>
                        <TableCell className="px-4 py-3.5 text-right font-mono text-sm text-accent-green">{signal.tp_price}</TableCell>
                        <TableCell className="px-4 py-3.5 text-center font-mono text-sm font-semibold text-text-primary">{Number(signal.planned_rr).toFixed(1)}R</TableCell>
                        <TableCell className="px-4 py-3.5 text-xs text-text-secondary">{formatDistanceToNow(new Date(signal.triggered_at), { addSuffix: true })}</TableCell>
                        <TableCell className="px-4 py-3.5">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${signal.status === SignalStatus.ClosedWin ? 'bg-accent-green/20 text-accent-green' : signal.status === SignalStatus.ClosedLoss ? 'bg-rose-500/20 text-rose-400' : 'bg-accent-yellow/20 text-accent-yellow'}`}>
                            {signal.status}
                          </span>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
        </TabsContent>

        {/* HEALTH HISTORY TAB */}
        <TabsContent value="history" className="space-y-6 focus:outline-none animate-in fade-in duration-200">
          <div className="p-6 rounded-2xl border border-border-default bg-bg-surface">
            <h3 className="text-base font-bold text-text-primary flex items-center gap-2 border-b border-border-default pb-3 mb-4">
              <Clock className="w-5 h-5 text-accent-blue" />
              Health Calculations History
            </h3>
            {isHistoryLoading ? (
              <div className="space-y-4">{[...Array(4)].map((_, i) => <Skeleton key={i} className="h-12 w-full bg-bg-elevated" />)}</div>
            ) : !healthHistory || healthHistory.length === 0 ? (
              <div className="text-center py-12"><p className="text-sm text-text-secondary">No historical health records yet.</p></div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent border-b border-border-default">
                      {['Calculation Date', 'Health Score', 'Win Rate', 'Profit Factor', 'R-Capture', 'Degrading?'].map((h) => (
                        <TableHead key={h} className="text-text-secondary text-xs font-semibold px-4 py-3">{h}</TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {healthHistory.map((row) => (
                      <TableRow key={row.id} className="border-b border-border-default hover:bg-bg-elevated/20">
                        <TableCell className="px-4 py-3.5 text-xs text-text-primary">
                          {formatDistanceToNow(parseISO(row.calculated_at), { addSuffix: true })}
                          <span className="text-[10px] text-text-secondary block font-mono mt-0.5">{new Date(row.calculated_at).toUTCString()}</span>
                        </TableCell>
                        <TableCell className="px-4 py-3.5 font-mono font-extrabold text-sm">
                          <span className={row.health_score > 70 ? 'text-accent-green' : row.health_score >= 50 ? 'text-accent-yellow' : 'text-accent-orange'}>{Math.round(row.health_score)}%</span>
                        </TableCell>
                        <TableCell className="px-4 py-3.5 font-mono text-sm text-text-primary">{formatPct(row.win_rate)}</TableCell>
                        <TableCell className="px-4 py-3.5 font-mono text-sm text-text-primary">{formatDec(row.profit_factor)}</TableCell>
                        <TableCell className="px-4 py-3.5 font-mono text-sm text-text-primary">{formatPct(row.r_capture_rate)}</TableCell>
                        <TableCell className="px-4 py-3.5">
                          {row.is_degrading ? (
                            <span className="text-xs font-bold text-accent-orange bg-accent-orange/10 px-2 py-0.5 rounded border border-accent-orange/20 inline-flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" /> Yes
                            </span>
                          ) : <span className="text-xs font-semibold text-text-secondary">No</span>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
        </TabsContent>

        {/* AI INSIGHTS TAB */}
        <TabsContent value="insights" className="space-y-6 focus:outline-none animate-in fade-in duration-200">
          {criticalInsightsCount > 0 && (
            <div className="flex items-center gap-3 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400">
              <ShieldAlert className="w-5 h-5 flex-shrink-0" />
              <span className="text-sm font-semibold">{criticalInsightsCount} critical insight{criticalInsightsCount !== 1 ? 's' : ''} require your attention</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <Brain className="w-5 h-5 text-accent-blue" />
              <span className="text-sm font-bold text-text-primary">AI Insights</span>
            </div>
            <div className="flex items-center gap-2">
              {unreadInsightsCount > 0 && (
                <Button size="sm" variant="outline" className="border-border-default text-text-secondary hover:bg-bg-elevated text-xs"
                  onClick={async () => { try { await dismissAllMutation.mutateAsync(); toast.success('All insights dismissed'); } catch { toast.error('Failed to dismiss'); } }}
                  disabled={dismissAllMutation.isPending}>
                  {dismissAllMutation.isPending ? 'Dismissing...' : 'Dismiss All'}
                </Button>
              )}
              <Button size="sm" className="bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-semibold flex items-center gap-1.5"
                onClick={async () => { try { await generateInsightsMutation.mutateAsync({ days: 30 }); toast.success('Insights generation started.'); setTimeout(() => refetchInsights(), 5000); } catch (e: unknown) { toast.error(e instanceof Error ? e.message : 'Failed'); } }}
                disabled={generateInsightsMutation.isPending}>
                <Sparkles className={`w-3.5 h-3.5 ${generateInsightsMutation.isPending ? 'animate-pulse' : ''}`} />
                {generateInsightsMutation.isPending ? 'Generating...' : 'Generate Fresh Insights'}
              </Button>
            </div>
          </div>
          {isInsightsLoading ? (
            <div className="space-y-4">{[...Array(3)].map((_, i) => <Skeleton key={i} className="h-28 w-full bg-bg-elevated" />)}</div>
          ) : !insights || insights.filter((i) => !i.is_dismissed).length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center gap-4 border border-border-default rounded-2xl bg-bg-surface">
              <Brain className="w-12 h-12 text-text-secondary opacity-30" />
              <div className="space-y-1">
                <h3 className="font-bold text-text-primary">No insights yet</h3>
                <p className="text-xs text-text-secondary max-w-sm">Generate fresh insights to see AI-observed patterns from your signal history.</p>
              </div>
            </div>
          ) : (
            <div className="space-y-8">
              {(['critical', 'warning', 'positive', 'neutral'] as const).map((severity) => {
                const group = insights.filter((i) => !i.is_dismissed && i.severity === severity);
                if (group.length === 0) return null;
                const cfg = {
                  critical: { label: 'Critical', hdr: 'text-rose-400', card: 'border-rose-500/30 bg-rose-500/5', badge: 'bg-rose-500/15 text-rose-400 border-rose-500/30', dot: 'bg-rose-500' },
                  warning: { label: 'Warning', hdr: 'text-accent-orange', card: 'border-accent-orange/30 bg-accent-orange/5', badge: 'bg-accent-orange/15 text-accent-orange border-accent-orange/30', dot: 'bg-accent-orange' },
                  positive: { label: 'Positive', hdr: 'text-accent-green', card: 'border-accent-green/30 bg-accent-green/5', badge: 'bg-accent-green/15 text-accent-green border-accent-green/30', dot: 'bg-accent-green' },
                  neutral: { label: 'Neutral', hdr: 'text-text-secondary', card: 'border-border-default bg-bg-surface', badge: 'bg-bg-elevated text-text-secondary border-border-default', dot: 'bg-zinc-500' },
                }[severity];
                return (
                  <div key={severity} className="space-y-3">
                    <div className="flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full ${cfg.dot}`} />
                      <h4 className={`text-xs font-bold uppercase tracking-wider ${cfg.hdr}`}>{cfg.label} ({group.length})</h4>
                    </div>
                    <div className="space-y-3">
                      {group.map((insight) => (
                        <div key={insight.id} className={`p-5 rounded-xl border ${cfg.card} space-y-3`}>
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-2 flex-wrap">
                              <Badge variant="outline" className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 ${cfg.badge}`}>{insight.category.replace('_', ' ')}</Badge>
                              <h5 className="text-sm font-bold text-text-primary">{insight.title}</h5>
                            </div>
                            <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-text-secondary hover:text-text-primary hover:bg-bg-elevated flex-shrink-0"
                              onClick={async () => { try { await dismissInsightMutation.mutateAsync({ insightId: insight.id, strategyId: id }); } catch { toast.error('Failed to dismiss'); } }}
                              disabled={dismissInsightMutation.isPending}>
                              <X className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                          <p className="text-sm text-text-secondary leading-relaxed">{insight.detail}</p>
                          {insight.action_recommended && (
                            <div className="flex items-start gap-2 p-3 rounded-lg bg-bg-base/60 border border-border-default/60">
                              <ChevronRight className="w-4 h-4 text-accent-blue flex-shrink-0 mt-0.5" />
                              <p className="text-xs font-medium text-text-primary">{insight.action_recommended}</p>
                            </div>
                          )}
                          <span className="text-[10px] text-text-secondary">Backed by <strong className="text-text-primary">{insight.data_points}</strong> signals · {formatDistanceToNow(new Date(insight.generated_at), { addSuffix: true })}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* VERSION TIMELINE */}
      <div className="p-6 rounded-2xl border border-border-default bg-bg-surface space-y-6 mt-8">
        <h3 className="text-base font-bold text-text-primary flex items-center gap-2 border-b border-border-default pb-3">
          <GitBranch className="w-5 h-5 text-accent-blue" />
          Strategy Version History
        </h3>
        {isVersionsLoading ? (
          <Skeleton className="h-16 w-full bg-bg-elevated" />
        ) : !versions || versions.length === 0 ? (
          <p className="text-xs text-text-secondary">No previous versions registered.</p>
        ) : (
          <div className="relative border-l border-border-default ml-4 pl-6 space-y-8 py-2">
            {versions.map((ver, idx) => {
              const isCurrent = ver.version === strategy.version;
              return (
                <div key={ver.id} className="relative group">
                  <span className={`absolute -left-[31px] top-1 w-4.5 h-4.5 rounded-full border-4 flex items-center justify-center transition-all ${isCurrent ? 'bg-accent-blue border-bg-surface ring-4 ring-accent-blue/10 scale-110' : 'bg-bg-elevated border-border-default'}`} />
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-text-primary">Version {ver.version}</span>
                      {isCurrent && <Badge className="bg-accent-blue/15 text-accent-blue border-accent-blue/30 text-[9px] uppercase px-1.5 py-0">Active Current</Badge>}
                      <span className="text-[10px] text-text-secondary">{new Date(ver.created_at).toLocaleDateString()}</span>
                    </div>
                    <p className="text-xs text-text-secondary max-w-xl">{ver.notes || (idx === 0 ? 'Initial strategy launch' : 'Modified parameters or assets')}</p>
                    <Button size="sm" variant="ghost" onClick={() => { setSelectedOldVersion(ver); setIsRulesOpen(true); }}
                      className="h-7 text-[10px] text-accent-blue hover:bg-bg-elevated flex items-center gap-1 pl-0 mt-1">
                      <Eye className="w-3.5 h-3.5" /> View JSON Rules
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* CHANGE STATUS MODAL */}
      <Dialog open={isStatusOpen} onOpenChange={setIsStatusOpen}>
        <DialogContent className="bg-bg-surface border-border-default text-text-primary sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <Sliders className="w-5 h-5 text-accent-yellow" />
              Strategy Lifecycle Management
            </DialogTitle>
            <DialogDescription className="text-text-secondary text-xs">
              Transition this strategy through its operational lifecycle. Click a highlighted status to select it.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5 py-2">
            {/* Current status */}
            <div className="flex items-center justify-between text-sm bg-bg-base/40 p-3 rounded-lg border border-border-default/40">
              <span className="text-text-secondary font-medium">Current Status:</span>
              <Badge variant="outline" className={`text-[10px] uppercase font-bold tracking-wider ${getStatusBadgeStyles(strategy.status)}`}>
                {strategy.status}
              </Badge>
            </div>

            {/* Lifecycle flow */}
            <div className="p-4 rounded-xl bg-bg-elevated/40 border border-border-default/50">
              <p className="text-[10px] text-text-secondary font-bold uppercase tracking-wider mb-3">Lifecycle Flow</p>
              <LifecycleFlow
                current={strategy.status}
                validNext={validNextStatuses}
                onSelect={(s) => { setIsStatusOpen(false); handleSelectStatus(s); }}
              />
            </div>

            {validNextStatuses.length === 0 && (
              <p className="text-xs text-accent-orange font-medium bg-accent-orange/5 p-3 rounded-lg border border-accent-orange/20">
                No further transitions are allowed from this terminal state ({strategy.status}).
              </p>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setIsStatusOpen(false)} className="border-border-default text-text-primary hover:bg-bg-elevated">
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* CONFIRM TRANSITION MODAL */}
      <Dialog open={confirmStatusOpen} onOpenChange={setConfirmStatusOpen}>
        <DialogContent className="bg-bg-surface border-border-default text-text-primary sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-accent-yellow" />
              Confirm Status Transition
            </DialogTitle>
            <DialogDescription className="text-text-secondary text-xs">
              Transitioning from <strong>{strategy.status}</strong> → <strong>{pendingStatus}</strong>. This action is logged.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-text-secondary">Transition Notes / Reason</label>
              <textarea
                value={statusNotes}
                onChange={(e) => setStatusNotes(e.target.value)}
                placeholder="Provide rationale for this state transition..."
                rows={3}
                className="w-full rounded-md bg-bg-elevated border border-border-default p-2.5 text-sm text-text-primary focus:border-accent-blue focus:outline-none"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setConfirmStatusOpen(false)} className="border-border-default text-text-primary hover:bg-bg-elevated">Cancel</Button>
            <Button onClick={handleConfirmTransition} disabled={transitionMutation.isPending} className="bg-accent-yellow hover:bg-accent-yellow/90 text-bg-base font-bold">
              {transitionMutation.isPending ? 'Transitioning...' : 'Confirm Transition'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* RULES VIEWER MODAL */}
      <Dialog open={isRulesOpen} onOpenChange={setIsRulesOpen}>
        <DialogContent className="bg-bg-surface border-border-default text-text-primary sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <Cpu className="w-5 h-5 text-accent-blue" />
              {selectedOldVersion?.name} — V{selectedOldVersion?.version} Rules
            </DialogTitle>
            <DialogDescription className="text-text-secondary text-xs">Read-only view of strategy rules JSON.</DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <div className="bg-bg-base/80 rounded-lg p-4 border border-border-default overflow-y-auto max-h-[300px]">
              <pre className="font-mono text-xs text-accent-blue leading-relaxed">
                {selectedOldVersion?.rules_json ? JSON.stringify(selectedOldVersion.rules_json, null, 2) : '{}'}
              </pre>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={() => setIsRulesOpen(false)} className="bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-semibold">Close Viewer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* EDIT DRAWER */}
      <Sheet open={isEditOpen} onOpenChange={setIsEditOpen}>
        <StrategyForm
          strategy={strategy}
          onSuccess={() => { refetchStrategy(); refetchVersions(); setIsEditOpen(false); }}
          onClose={() => setIsEditOpen(false)}
        />
      </Sheet>
    </div>
  );
}
