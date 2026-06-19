'use client';

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { get, ApiError } from '@/lib/api';
import { Signal, SignalStatus, SignalOutcome } from '@quant-os/shared-types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Separator } from '@/components/ui/separator';
import {
  TradingChart,
  type CandleData,
  type SignalMarker,
  type PriceLine,
} from '@/components/charts/trading-chart';
import {
  ArrowLeft,
  Play,
  Pause,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  SkipForward,
  TrendingUp,
  TrendingDown,
  Target,
  Shield,
  Activity,
  Gauge,
  Crosshair,
  Zap,
  Plus,
  Minus,
} from 'lucide-react';

interface ReplayData {
  signal: Signal;
  candles: CandleData[];
  markers: SignalMarker[];
  priceLines: PriceLine[];
}

const SPEED_OPTIONS: Array<0.5 | 1 | 2 | 5> = [0.5, 1, 2, 5];

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0s';
  const totalSec = Math.floor(ms / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${totalSec}s`;
}

function formatPrice(price: number | null | undefined): string {
  if (price == null || !Number.isFinite(price)) return '—';
  const abs = Math.abs(price);
  if (abs >= 1000) return price.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (abs >= 1) return price.toFixed(4);
  return price.toFixed(5);
}

function formatR(r: number | null | undefined): string {
  if (r == null || !Number.isFinite(r)) return '—';
  const sign = r > 0 ? '+' : '';
  return `${sign}${r.toFixed(2)}R`;
}

function outcomeColor(outcome: string | null | undefined): string {
  switch (outcome) {
    case 'win':
      return 'text-accent-green border-accent-green/40 bg-accent-green/10';
    case 'loss':
      return 'text-rose-400 border-rose-500/40 bg-rose-500/10';
    case 'early_exit':
      return 'text-blue-400 border-blue-500/40 bg-blue-500/10';
    case 'expired':
      return 'text-amber-400 border-amber-500/40 bg-amber-500/10';
    case 'breakeven':
      return 'text-slate-300 border-slate-500/40 bg-slate-500/10';
    case 'not_taken':
      return 'text-slate-400 border-slate-500/40 bg-slate-500/10';
    default:
      return 'text-slate-300 border-slate-600/40 bg-slate-700/10';
  }
}

function outcomeLabel(outcome: string | null | undefined): string {
  if (!outcome) return 'OPEN';
  return outcome.toUpperCase().replace('_', ' ');
}

function statusBadgeClass(status: string): string {
  if (status === SignalStatus.ClosedWin) return 'bg-accent-green/20 text-accent-green border-accent-green/40';
  if (status === SignalStatus.ClosedLoss) return 'bg-rose-500/20 text-rose-400 border-rose-500/40';
  if (status === SignalStatus.ClosedEarlyExit) return 'bg-blue-500/20 text-blue-400 border-blue-500/40';
  if (status === SignalStatus.ClosedBreakeven) return 'bg-slate-500/20 text-slate-300 border-slate-500/40';
  if (status === SignalStatus.Expired) return 'bg-amber-500/20 text-amber-400 border-amber-500/40';
  if (status === SignalStatus.Executed) return 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40';
  return 'bg-slate-700/30 text-slate-300 border-slate-600/40';
}

export default function ReplayPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const signalId = params.id;
  const chartContainerRef = useRef<HTMLDivElement>(null);

  // ───────── DATA ─────────
  const { data, isLoading, error, refetch } = useQuery<ReplayData, ApiError>({
    queryKey: ['replay', signalId],
    queryFn: () => get<ReplayData>(`/charts/replay/${signalId}`),
    enabled: !!signalId,
    staleTime: 30_000,
  });

  // ───────── STATE ─────────
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<0.5 | 1 | 2 | 5>(1);
  const [maxFavorableR, setMaxFavorableR] = useState(0);
  const [chartHeight, setChartHeight] = useState(600);

  const signal: Signal | undefined = data?.signal;
  const allCandles: CandleData[] = data?.candles ?? [];
  const allMarkers: SignalMarker[] = data?.markers ?? [];
  const priceLines: PriceLine[] = data?.priceLines ?? [];

  // ───────── CHART HEIGHT ─────────
  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el) return;
    const update = () => setChartHeight(el.clientHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ───────── KEY INDICES ─────────
  const indices = useMemo(() => {
    if (!signal || allCandles.length === 0) {
      return { start: 0, signal: 0, entry: -1, close: -1 };
    }
    const findIdx = (ts: number) => {
      for (let i = 0; i < allCandles.length; i++) {
        const c = allCandles[i];
        if (c && new Date(c.time).getTime() >= ts) return i;
      }
      return allCandles.length - 1;
    };
    const triggeredMs = new Date(signal.triggered_at).getTime();
    return {
      start: findIdx(triggeredMs - 48 * 3600 * 1000),
      signal: findIdx(triggeredMs),
      entry: signal.executed_at ? findIdx(new Date(signal.executed_at).getTime()) : -1,
      close: signal.closed_at ? findIdx(new Date(signal.closed_at).getTime()) : -1,
    };
  }, [signal, allCandles]);

  // ───────── INITIAL POSITION ─────────
  const initRef = useRef(false);
  useEffect(() => {
    if (allCandles.length > 0 && !initRef.current) {
      setCurrentIndex(indices.start);
      setMaxFavorableR(0);
      initRef.current = true;
    }
  }, [allCandles.length, indices.start]);

  // Reset init when signalId changes
  useEffect(() => {
    initRef.current = false;
    setIsPlaying(false);
    setMaxFavorableR(0);
  }, [signalId]);

  // ───────── PLAYBACK LOOP ─────────
  useEffect(() => {
    if (!isPlaying || allCandles.length === 0) return;
    const ms = 1000 / playbackSpeed;
    const id = window.setInterval(() => {
      setCurrentIndex(prev => {
        if (prev >= allCandles.length - 1) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, ms);
    return () => window.clearInterval(id);
  }, [isPlaying, playbackSpeed, allCandles.length]);

  // ───────── MAX FAVORABLE R TRACKING ─────────
  useEffect(() => {
    if (!signal || currentIndex < 0) return;
    const entry = Number(signal.entry_price);
    const sl = Number(signal.sl_price);
    if (entry === sl) return;
    let bestR = 0;
    for (let i = 0; i <= currentIndex && i < allCandles.length; i++) {
      const c = allCandles[i];
      if (!c) continue;
      const high = Number(c.high);
      let r = 0;
      if (signal.direction === 'long') r = (high - entry) / (entry - sl);
      else r = (entry - high) / (sl - entry);
      if (r > bestR) bestR = r;
    }
    setMaxFavorableR(bestR);
  }, [currentIndex, signal, allCandles]);

  // ───────── KEYBOARD SHORTCUTS ─────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target && target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying(p => !p);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        setCurrentIndex(i => Math.min(i + 1, Math.max(0, allCandles.length - 1)));
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        setCurrentIndex(i => Math.max(i - 1, 0));
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        setCurrentIndex(indices.start);
        setIsPlaying(false);
        setMaxFavorableR(0);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setPlaybackSpeed(s => {
          if (s === 0.5) return 1;
          if (s === 1) return 2;
          if (s === 2) return 5;
          return s;
        });
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        setPlaybackSpeed(s => {
          if (s === 1) return 0.5;
          if (s === 2) return 1;
          if (s === 5) return 2;
          return s;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [allCandles.length, indices.start]);

  // ───────── LIVE CALCULATIONS ─────────
  const currentCandle = allCandles[currentIndex];

  const live = useMemo(() => {
    if (!signal || !currentCandle) return null;
    const entry = Number(signal.entry_price);
    const sl = Number(signal.sl_price);
    const tp = Number(signal.tp_price);
    const cur = Number(currentCandle.close);
    let r = 0;
    if (signal.direction === 'long') r = (cur - entry) / (entry - sl);
    else r = (entry - cur) / (sl - entry);
    const triggeredMs = new Date(signal.triggered_at).getTime();
    const candleMs = new Date(currentCandle.time).getTime();
    const elapsedMs = Math.max(0, candleMs - triggeredMs);
    const distToTpPct = tp !== cur ? Math.abs((tp - cur) / cur) * 100 : 0;
    return { r, cur, entry, sl, tp, elapsedMs, distToTpPct };
  }, [signal, currentCandle]);

  // ───────── VISIBLE MARKERS ─────────
  // TradingChart already filters markers by replayIndex, but we also gate on signal/entry existence
  const chartMarkers = useMemo<SignalMarker[]>(() => {
    if (!signal) return [];
    return allMarkers.filter(m => {
      if (m.type === 'entry') {
        return m.time >= signal.triggered_at;
      }
      return true;
    });
  }, [allMarkers, signal]);

  // ───────── CONTROL HANDLERS ─────────
  const togglePlay = useCallback(() => setIsPlaying(p => !p), []);
  const reset = useCallback(() => {
    setCurrentIndex(indices.start);
    setIsPlaying(false);
    setMaxFavorableR(0);
  }, [indices.start]);
  const stepPrev = useCallback(() => {
    setCurrentIndex(i => Math.max(i - 1, 0));
  }, []);
  const stepNext = useCallback(() => {
    setCurrentIndex(i => Math.min(i + 1, Math.max(0, allCandles.length - 1)));
  }, [allCandles.length]);
  const goLast = useCallback(() => {
    setCurrentIndex(Math.max(0, allCandles.length - 1));
  }, [allCandles.length]);
  const jumpTo = useCallback((idx: number) => {
    if (idx < 0) return;
    setCurrentIndex(idx);
    setIsPlaying(false);
  }, []);

  const cycleSpeed = useCallback((dir: 1 | -1) => {
    setPlaybackSpeed(s => {
      if (dir === 1) {
        if (s === 0.5) return 1;
        if (s === 1) return 2;
        if (s === 2) return 5;
        return s;
      } else {
        if (s === 1) return 0.5;
        if (s === 2) return 1;
        if (s === 5) return 2;
        return s;
      }
    });
  }, []);

  // ───────── RENDER STATES ─────────
  if (isLoading) {
    return (
      <div className="-m-6 h-[calc(100vh-4rem)] flex items-center justify-center bg-bg-base">
        <div className="flex flex-col items-center gap-3">
          <Skeleton className="h-12 w-12 rounded-full" />
          <Skeleton className="h-4 w-48" />
          <p className="text-xs text-text-tertiary">Loading replay data…</p>
        </div>
      </div>
    );
  }

  if (error || !data || !signal) {
    return (
      <div className="-m-6 h-[calc(100vh-4rem)] flex items-center justify-center bg-bg-base">
        <div className="flex flex-col items-center gap-3 max-w-md text-center">
          <div className="w-12 h-12 rounded-full bg-rose-500/20 flex items-center justify-center">
            <Crosshair className="w-6 h-6 text-rose-400" />
          </div>
          <h2 className="text-lg font-semibold text-text-primary">Failed to load replay</h2>
          <p className="text-xs text-text-tertiary">
            {(error as ApiError | null)?.message || 'No data returned for this signal.'}
          </p>
          <div className="flex gap-2 mt-2">
            <Button onClick={() => router.push('/signals')} variant="outline" size="sm">
              <ArrowLeft className="w-4 h-4 mr-1" /> Back to Signals
            </Button>
            <Button onClick={() => refetch()} size="sm">
              <RotateCcw className="w-4 h-4 mr-1" /> Retry
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const isLong = signal.direction === 'long';
  const dirColor = isLong ? 'text-accent-green' : 'text-rose-400';
  const dirBg = isLong ? 'bg-accent-green/15 border-accent-green/40' : 'bg-rose-500/15 border-rose-500/40';
  const totalCandles = allCandles.length;
  const progressPct = totalCandles > 0 ? (currentIndex / Math.max(1, totalCandles - 1)) * 100 : 0;
  const planned = Number(signal.planned_rr) || 0;
  const actual = signal.actual_rr != null ? Number(signal.actual_rr) : null;
  const atEnd = currentIndex >= totalCandles - 1;
  const aiConf = signal.ai_confidence != null ? Number(signal.ai_confidence) : null;

  return (
    <div className="-m-6 h-[calc(100vh-4rem)] flex flex-col bg-bg-base text-text-primary">
      {/* ───────── TOP BAR (48px) ───────── */}
      <div className="h-12 shrink-0 border-b border-border-default bg-bg-surface px-4 flex items-center justify-between gap-3 select-none">
        <div className="flex items-center gap-3 min-w-0">
          <Button
            onClick={() => router.push('/signals')}
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-text-secondary hover:text-text-primary"
          >
            <ArrowLeft className="w-4 h-4 mr-1" />
            Back
          </Button>
          <Separator orientation="vertical" className="h-5" />
          <Activity className="w-4 h-4 text-indigo-400 shrink-0" />
          <span className="font-mono text-xs text-text-tertiary truncate hidden sm:inline">
            {signal.id.slice(0, 8)}
          </span>
          <span className="font-semibold text-sm text-text-primary truncate">{signal.pair}</span>
          <Badge variant="outline" className={`text-[10px] uppercase font-bold ${statusBadgeClass(signal.status)}`}>
            {signal.status}
          </Badge>
          <Badge variant="outline" className={`text-[10px] uppercase font-bold ${dirBg}`}>
            {isLong ? <TrendingUp className="w-3 h-3 mr-0.5" /> : <TrendingDown className="w-3 h-3 mr-0.5" />}
            {signal.direction}
          </Badge>
        </div>
        <div className="hidden md:flex items-center gap-3 text-[10px] text-text-tertiary font-mono">
          <span className="flex items-center gap-1">
            <kbd className="px-1.5 py-0.5 rounded bg-bg-elevated border border-border-default">←</kbd>
            <kbd className="px-1.5 py-0.5 rounded bg-bg-elevated border border-border-default">→</kbd>
            step
          </span>
          <span className="flex items-center gap-1">
            <kbd className="px-1.5 py-0.5 rounded bg-bg-elevated border border-border-default">Space</kbd>
            play
          </span>
          <span className="flex items-center gap-1">
            <kbd className="px-1.5 py-0.5 rounded bg-bg-elevated border border-border-default">R</kbd>
            reset
          </span>
        </div>
      </div>

      {/* ───────── CONTENT (flex-1) ───────── */}
      <div className="flex-1 flex min-h-0">
        {/* ───────── LEFT PANEL (280px) ───────── */}
        <aside className="w-[280px] shrink-0 border-r border-border-default bg-bg-surface flex flex-col min-h-0">
          {/* SECTION 1 — SIGNAL INFO */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
            {/* Pair + Direction */}
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[10px] text-text-tertiary uppercase tracking-wider font-bold">Pair</div>
                <div className="text-base font-bold text-text-primary">{signal.pair}</div>
              </div>
              <Badge variant="outline" className={`text-[11px] font-bold px-2 py-0.5 ${dirBg}`}>
                {isLong ? '▲ LONG' : '▼ SHORT'}
              </Badge>
            </div>

            {/* Price levels */}
            <div className="space-y-1.5">
              <PriceRow
                label="Entry"
                value={formatPrice(Number(signal.entry_price))}
                color="text-blue-400"
                bg="bg-blue-500/10 border-blue-500/30"
                icon={<Crosshair className="w-3 h-3" />}
              />
              <PriceRow
                label="Stop Loss"
                value={formatPrice(Number(signal.sl_price))}
                color="text-rose-400"
                bg="bg-rose-500/10 border-rose-500/30"
                icon={<Shield className="w-3 h-3" />}
              />
              <PriceRow
                label="Take Profit"
                value={formatPrice(Number(signal.tp_price))}
                color="text-accent-green"
                bg="bg-accent-green/10 border-accent-green/30"
                icon={<Target className="w-3 h-3" />}
              />
            </div>

            <Separator />

            {/* R:R */}
            <div className="space-y-1.5">
              <MetricRow label="Planned R:R" value={`1 : ${planned.toFixed(2)}`} valueClass="text-text-primary" />
              {actual != null && (
                <MetricRow
                  label="Actual R:R"
                  value={`1 : ${actual.toFixed(2)}`}
                  valueClass={
                    actual >= planned
                      ? 'text-accent-green font-bold'
                      : actual >= planned * 0.5
                        ? 'text-amber-400 font-bold'
                        : 'text-rose-400 font-bold'
                  }
                />
              )}
              {signal.outcome != null && (
                <div className="flex items-center justify-between text-xs">
                  <span className="text-text-tertiary">Outcome</span>
                  <Badge variant="outline" className={`text-[10px] font-bold ${outcomeColor(signal.outcome)}`}>
                    {outcomeLabel(signal.outcome)}
                  </Badge>
                </div>
              )}
            </div>

            <Separator />

            {/* Market context */}
            <div className="space-y-1.5">
              <div className="text-[10px] text-text-tertiary uppercase tracking-wider font-bold mb-1">Context</div>
              {signal.session && <MetricRow label="Session" value={signal.session} />}
              {signal.market_regime && <MetricRow label="Regime" value={signal.market_regime} />}
              {signal.htf_bias && (
                <div className="flex items-center justify-between text-xs">
                  <span className="text-text-tertiary">HTF Bias</span>
                  <Badge
                    variant="outline"
                    className={`text-[10px] font-bold ${
                      /bull/i.test(signal.htf_bias)
                        ? 'bg-accent-green/10 text-accent-green border-accent-green/40'
                        : /bear/i.test(signal.htf_bias)
                          ? 'bg-rose-500/10 text-rose-400 border-rose-500/40'
                          : 'bg-slate-500/10 text-slate-300 border-slate-500/40'
                    }`}
                  >
                    {signal.htf_bias}
                  </Badge>
                </div>
              )}
              {aiConf != null && (
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-text-tertiary">AI Confidence</span>
                    <span className="font-mono text-text-primary font-semibold">
                      {aiConf > 1 ? Math.round(aiConf) : Math.round(aiConf * 100)}%
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full bg-bg-elevated rounded-full overflow-hidden">
                    <div
                      className="h-full bg-indigo-500 transition-all"
                      style={{ width: `${Math.max(0, Math.min(100, aiConf > 1 ? aiConf : aiConf * 100))}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            <Separator />

            {/* At Signal Time — indicator snapshot */}
            <div>
              <div className="text-[10px] text-text-tertiary uppercase tracking-wider font-bold mb-2 flex items-center gap-1">
                <Gauge className="w-3 h-3" /> At Signal Time
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                <SnapshotCell label="HTF Bias" value={signal.htf_bias ?? '—'} />
                <SnapshotCell label="Session" value={signal.session ?? '—'} />
                <SnapshotCell label="Regime" value={signal.market_regime ?? '—'} />
                <SnapshotCell label="Type" value={signal.type?.toUpperCase() ?? '—'} />
                <SnapshotCell
                  label="Status"
                  value={(signal.status ?? '—').toString().replace('SignalStatus.', '')}
                />
                <SnapshotCell
                  label="AI Conf."
                  value={aiConf != null ? `${aiConf > 1 ? Math.round(aiConf) : Math.round(aiConf * 100)}%` : '—'}
                />
              </div>
              <p className="mt-2 text-[9px] text-text-tertiary italic">
                Full indicator snapshot (ATR / RSI / structure) is recorded at execution time by the strategy.
              </p>
            </div>
          </div>

          <Separator />

          {/* SECTION 2 — REPLAY CONTROLS */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
            <div className="text-[10px] text-text-tertiary uppercase tracking-wider font-bold flex items-center gap-1">
              <Zap className="w-3 h-3" /> Replay Controls
            </div>

            {/* Progress bar */}
            <div>
              <div className="flex items-center justify-between text-[10px] text-text-tertiary mb-1">
                <span>
                  Candle <span className="text-text-primary font-mono">{currentIndex + 1}</span> of{' '}
                  <span className="text-text-primary font-mono">{totalCandles}</span>
                </span>
                <span className="font-mono">{progressPct.toFixed(0)}%</span>
              </div>
              <div className="h-1.5 w-full bg-bg-elevated rounded-full overflow-hidden">
                <div
                  className="h-full bg-indigo-500 transition-all duration-100"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {/* Transport row */}
            <div className="grid grid-cols-5 gap-1">
              <Button
                onClick={reset}
                variant="outline"
                size="sm"
                className="h-9 px-1"
                title="Reset to start (R)"
                disabled={totalCandles === 0}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </Button>
              <Button
                onClick={stepPrev}
                variant="outline"
                size="sm"
                className="h-9 px-1"
                title="Previous candle (←)"
                disabled={currentIndex <= 0}
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <Button
                onClick={togglePlay}
                size="sm"
                className="h-9 px-1 bg-indigo-600 hover:bg-indigo-700 text-white"
                title="Play / Pause (Space)"
                disabled={totalCandles === 0}
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </Button>
              <Button
                onClick={stepNext}
                variant="outline"
                size="sm"
                className="h-9 px-1"
                title="Next candle (→)"
                disabled={atEnd}
              >
                <ChevronRight className="w-4 h-4" />
              </Button>
              <Button
                onClick={goLast}
                variant="outline"
                size="sm"
                className="h-9 px-1"
                title="Jump to last candle"
                disabled={atEnd}
              >
                <SkipForward className="w-3.5 h-3.5" />
              </Button>
            </div>

            {/* Speed row */}
            <div>
              <div className="text-[10px] text-text-tertiary mb-1">Speed</div>
              <div className="grid grid-cols-4 gap-1">
                {SPEED_OPTIONS.map(s => (
                  <button
                    key={s}
                    onClick={() => setPlaybackSpeed(s)}
                    className={`h-7 text-[11px] font-mono rounded border transition-colors ${
                      playbackSpeed === s
                        ? 'bg-blue-600/20 border-blue-500/60 text-blue-300 font-bold'
                        : 'bg-bg-elevated border-border-default text-text-secondary hover:text-text-primary hover:border-border-default/80'
                    }`}
                  >
                    {s}×
                  </button>
                ))}
              </div>
            </div>

            {/* Jump buttons */}
            <div className="space-y-1">
              <div className="text-[10px] text-text-tertiary mb-1">Jump</div>
              <div className="grid grid-cols-3 gap-1">
                <Button
                  onClick={() => jumpTo(indices.signal)}
                  variant="outline"
                  size="sm"
                  className="h-7 text-[10px] px-1"
                  disabled={indices.signal < 0}
                >
                  Signal
                </Button>
                <Button
                  onClick={() => jumpTo(indices.entry)}
                  variant="outline"
                  size="sm"
                  className="h-7 text-[10px] px-1"
                  disabled={indices.entry < 0}
                  title={signal.executed_at ? 'Jump to executed_at' : 'No executed_at on this signal'}
                >
                  Entry
                </Button>
                <Button
                  onClick={() => jumpTo(indices.close)}
                  variant="outline"
                  size="sm"
                  className="h-7 text-[10px] px-1"
                  disabled={indices.close < 0}
                  title={signal.closed_at ? 'Jump to closed_at' : 'No closed_at on this signal'}
                >
                  Close
                </Button>
              </div>
            </div>

            <Separator />

            {/* Live data panel */}
            <div className="space-y-2">
              <div className="text-[10px] text-text-tertiary uppercase tracking-wider font-bold flex items-center gap-1">
                <Activity className="w-3 h-3" /> Live
              </div>

              {/* Current price */}
              <div>
                <div className="text-[10px] text-text-tertiary">Current Price</div>
                <div className={`text-xl font-mono font-bold ${dirColor}`}>
                  {live ? formatPrice(live.cur) : '—'}
                </div>
              </div>

              {/* Current R */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="text-[10px] text-text-tertiary">Current R</div>
                  <div
                    className={`text-sm font-mono font-bold ${
                      !live
                        ? 'text-text-tertiary'
                        : live.r > 0
                          ? 'text-accent-green'
                          : live.r < 0
                            ? 'text-rose-400'
                            : 'text-text-secondary'
                    }`}
                  >
                    {live ? formatR(live.r) : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-text-tertiary">Max Fav. R</div>
                  <div className={`text-sm font-mono font-bold ${maxFavorableR > 0 ? 'text-accent-green' : 'text-text-tertiary'}`}>
                    {maxFavorableR > 0 ? formatR(maxFavorableR) : '0.00R'}
                  </div>
                </div>
              </div>

              {/* Time */}
              <div>
                <div className="flex items-center justify-between text-[10px] text-text-tertiary mb-0.5">
                  <span>Time from entry</span>
                  <span className="font-mono text-text-primary">{live ? formatDuration(live.elapsedMs) : '—'}</span>
                </div>
                <div className="flex items-center justify-between text-[10px] text-text-tertiary">
                  <span>Candle (UTC)</span>
                  <span className="font-mono text-text-secondary">
                    {currentCandle ? format(new Date(currentCandle.time), 'MMM dd HH:mm') : '—'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </aside>

        {/* ───────── CHART AREA ───────── */}
        <div ref={chartContainerRef} className="flex-1 min-w-0 min-h-0 bg-[#0D1117] relative">
          {totalCandles > 0 ? (
            <TradingChart
              candles={allCandles}
              markers={chartMarkers}
              priceLines={priceLines}
              replayIndex={currentIndex}
              height={chartHeight}
              className="w-full h-full"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-text-tertiary text-sm">
              No candles in replay window
            </div>
          )}

          {/* Speed indicator (top-right overlay) */}
          {isPlaying && (
            <div className="absolute top-3 right-3 z-10 flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-bg-surface/80 backdrop-blur border border-border-default text-[10px] text-text-secondary font-mono">
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
              PLAYING {playbackSpeed}×
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ───────── HELPERS ─────────

function PriceRow({
  label,
  value,
  color,
  bg,
  icon,
}: {
  label: string;
  value: string;
  color: string;
  bg: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className={`flex items-center justify-between p-2 rounded border ${bg}`}>
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider font-bold text-text-secondary">
        {icon}
        {label}
      </div>
      <div className={`text-sm font-mono font-bold ${color}`}>{value}</div>
    </div>
  );
}

function MetricRow({ label, value, valueClass }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex items-center justify-between text-xs">
      <span className="text-text-tertiary">{label}</span>
      <span className={`font-mono ${valueClass ?? 'text-text-primary'}`}>{value}</span>
    </div>
  );
}

function SnapshotCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-1.5 py-1 rounded bg-bg-elevated/50 border border-border-default/40">
      <div className="text-[9px] text-text-tertiary uppercase tracking-wider">{label}</div>
      <div className="text-text-primary font-mono truncate" title={value}>
        {value}
      </div>
    </div>
  );
}
