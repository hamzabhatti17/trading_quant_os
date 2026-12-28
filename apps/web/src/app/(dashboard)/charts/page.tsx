'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  BookOpen,
  Search,
  ChevronDown,
  Database,
  ExternalLink,
  TrendingUp,
  TrendingDown,
} from 'lucide-react';

import { OrderBookPanel } from '@/components/charts/OrderBookPanel';
import { useChartData } from '@/hooks/use-chart-data';
import { useChartMarkers } from '@/hooks/use-chart-markers';
import { useLiveCandles, type LiveCandle, type LiveStatus } from '@/hooks/use-live-candles';
import { useStrategies } from '@/hooks/use-strategies';
import { useSignal } from '@/hooks/use-signals';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import type { CandleData, SignalMarker } from '@/components/charts/trading-chart';

const TradingChart = dynamic(
  () => import('@/components/charts/trading-chart').then((m) => m.TradingChart),
  { ssr: false }
);

// ─── Pair catalogue (mirrors apps/api config/pairs.py) ──────────────────────
const PAIR_GROUPS: { label: string; pairs: string[] }[] = [
  {
    label: 'Crypto',
    pairs: ['BTCUSDT', 'PAXGUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'DOGEUSDT', 'AVAXUSDT', 'LINKUSDT', 'DOTUSDT'],
  },
  { label: 'Forex', pairs: ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'USDCHF', 'NZDUSD', 'EURGBP', 'EURJPY', 'GBPJPY'] },
  { label: 'Gold', pairs: ['XAUUSD'] },
  { label: 'Stocks', pairs: ['SPY', 'QQQ', 'DIA', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'NVDA', 'TSLA', 'META'] },
];
const ALL_PAIRS = PAIR_GROUPS.flatMap((g) => g.pairs);
// Pairs with a free real-time stream (Binance spot).
const LIVE_PAIRS = new Set(PAIR_GROUPS[0]!.pairs);
const PAIR_SET = new Set(ALL_PAIRS);

const TIMEFRAMES: { value: string; label: string }[] = [
  { value: '1m', label: '1m' },
  { value: '5m', label: '5m' },
  { value: '15m', label: '15m' },
  { value: '1h', label: '1h' },
  { value: '4h', label: '4h' },
  { value: '1d', label: '1D' },
  { value: '1w', label: '1W' },
];

const PERIODS: { value: string; label: string; days: number | null }[] = [
  { value: '1w', label: '1W', days: 7 },
  { value: '1m', label: '1M', days: 30 },
  { value: '3m', label: '3M', days: 90 },
  { value: '6m', label: '6M', days: 180 },
  { value: '1y', label: '1Y', days: 365 },
  { value: 'all', label: 'All', days: null },
];

const SIGNAL_TYPES: { value: 'all' | 'backtest' | 'paper' | 'live'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'backtest', label: 'Backtest' },
  { value: 'paper', label: 'Paper' },
  { value: 'live', label: 'Live' },
];

const TIMEFRAME_SET = new Set(TIMEFRAMES.map((t) => t.value));

function periodToRange(period: string): { from?: string; to?: string } {
  const p = PERIODS.find((x) => x.value === period);
  if (!p || p.days == null) return {};
  const to = new Date();
  const from = new Date(to.getTime() - p.days * 86_400_000);
  return { from: from.toISOString(), to: to.toISOString() };
}

function readUrlString(
  searchParams: ReturnType<typeof useSearchParams>,
  key: string,
  fallback: string,
  validate?: (v: string) => boolean
): string {
  const raw = searchParams.get(key);
  if (!raw) return fallback;
  if (validate && !validate(raw)) return fallback;
  return raw;
}

export default function ChartsPage() {
  return (
    <Suspense fallback={<ChartsPageSkeleton />}>
      <ChartsPageInner />
    </Suspense>
  );
}

function ChartsPageSkeleton() {
  return (
    <div className="-m-6 h-[calc(100vh-4rem)] flex flex-col bg-bg-base">
      <div className="h-14 border-b border-border-default bg-bg-surface" />
      <div className="flex-1 p-4">
        <Skeleton className="h-full w-full bg-bg-surface/50 border border-border-default rounded-lg" />
      </div>
      <div className="h-9 border-t border-border-default bg-bg-surface" />
    </div>
  );
}

function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86_400);
  const h = Math.floor((total % 86_400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${pad(h)}:${pad(m)}:${pad(sec)}`;
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

/** Live price, connection state and time left on the forming candle. */
function LiveBadge({ status, live }: { status: LiveStatus; live: LiveCandle | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const isLive = status === 'live' && live !== null;
  const up = live ? live.close >= live.open : true;
  return (
    <div
      data-testid="live-badge"
      className="absolute top-14 right-20 z-20 flex items-center gap-2 rounded-md border border-border-default bg-bg-surface/90 px-2.5 py-1 text-[11px] font-mono shadow-lg pointer-events-none select-none"
    >
      <span
        className={`h-2 w-2 rounded-full ${isLive ? 'bg-green-500 animate-pulse' : 'bg-yellow-500'}`}
      />
      <span className="font-bold uppercase tracking-wider text-text-secondary">
        {isLive ? 'Live' : status === 'reconnecting' ? 'Reconnecting' : 'Connecting'}
      </span>
      {live && (
        <>
          <span className={`font-bold ${up ? 'text-green-400' : 'text-red-400'}`}>
            {live.close.toLocaleString(undefined, { maximumFractionDigits: 8 })}
          </span>
          <span className="text-text-secondary">
            closes in <span className="font-bold text-text-primary">{formatCountdown(live.closesAt - now)}</span>
          </span>
        </>
      )}
    </div>
  );
}

function ChartsPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // ── URL state ────────────────────────────────────────────────────────────
  const symbol = readUrlString(searchParams, 'symbol', 'BTCUSDT', (v) => PAIR_SET.has(v));
  const tf = readUrlString(searchParams, 'tf', '1h', (v) => TIMEFRAME_SET.has(v)) as string;
  const period = readUrlString(searchParams, 'period', '3m', (v) => PERIODS.some((p) => p.value === v));
  const signalsOff = searchParams.get('signals') === 'off';
  const signalType = (readUrlString(searchParams, 'type', 'all', (v) =>
    SIGNAL_TYPES.some((s) => s.value === v)
  ) as 'all' | 'backtest' | 'paper' | 'live');
  const strategyFilter = searchParams.get('strategy') || 'all';

  // ── Local state ──────────────────────────────────────────────────────────
  const [showSignals, setShowSignals] = useState(!signalsOff);
  const [hoveredCandle, setHoveredCandle] = useState<CandleData | null>(null);
  const [selectedSignalId, setSelectedSignalId] = useState<string | null>(null);
  const [pairSearch, setPairSearch] = useState('');
  const [pairDropdownOpen, setPairDropdownOpen] = useState(false);
  const [bookOpen, setBookOpen] = useState(false);
  const [chartHeight, setChartHeight] = useState<number>(600);
  const pairButtonRef = useRef<HTMLButtonElement | null>(null);

  // ── Compute height from window (control bar 56 + topbar 64 + hover bar 36 = 156) ──
  useEffect(() => {
    const update = () => {
      setChartHeight(Math.max(320, window.innerHeight - 156));
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  // Open beside the chart where there is room for it; on a small screen it covers the chart.
  useEffect(() => setBookOpen(window.matchMedia('(min-width: 1280px)').matches), []);

  // Close pair dropdown on outside click
  useEffect(() => {
    if (!pairDropdownOpen) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-pair-dropdown]')) {
        setPairDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [pairDropdownOpen]);

  // ── URL updater ──────────────────────────────────────────────────────────
  const updateUrl = (updates: Record<string, string | null>) => {
    const params = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(updates)) {
      if (v === null || v === '') params.delete(k);
      else params.set(k, v);
    }
    const qs = params.toString();
    router.replace(qs ? `?${qs}` : '?', { scroll: false });
  };

  const setSymbol = (s: string) => {
    if (!PAIR_SET.has(s)) return;
    updateUrl({ symbol: s });
  };
  const setTimeframe = (t: string) => updateUrl({ tf: t });
  const setPeriod = (p: string) => updateUrl({ period: p });
  const toggleSignals = (b: boolean) => {
    setShowSignals(b);
    updateUrl({ signals: b ? null : 'off' });
  };
  const setSignalTypeFilter = (t: 'all' | 'backtest' | 'paper' | 'live') => {
    updateUrl({ type: t === 'all' ? null : t });
  };
  const setStrategyFilterUrl = (s: string) => {
    updateUrl({ strategy: s === 'all' ? null : s });
  };

  // ── Data hooks ───────────────────────────────────────────────────────────
  const range = useMemo(() => periodToRange(period), [period]);

  const chartQuery = useChartData({
    symbol,
    timeframe: tf,
    from: range.from,
    to: range.to,
    limit: 500,
  });

  const markersQuery = useChartMarkers({
    symbol,
    from: range.from,
    to: range.to,
    type: signalType === 'all' ? undefined : signalType,
    strategyId: strategyFilter === 'all' ? undefined : strategyFilter,
    enabled: showSignals,
  });

  const { data: strategiesData } = useStrategies({ limit: 100 });
  const signalDetailQuery = useSignal(selectedSignalId || '');

  const selectedSignalPriceLines = useMemo(() => {
    if (!selectedSignalId || !signalDetailQuery.data) return [];
    const sig = signalDetailQuery.data;
    return [
      {
        price: Number(sig.entry_price),
        color: '#58A6FF',
        lineWidth: 1.5,
        lineStyle: 1, // Dashed
        title: 'Entry',
        axisLabelVisible: true,
      },
      {
        price: Number(sig.sl_price),
        color: '#F78166', // red
        lineWidth: 1.5,
        lineStyle: 1, // Dashed
        title: 'SL',
        axisLabelVisible: true,
      },
      {
        price: Number(sig.tp_price),
        color: '#3FB950', // green
        lineWidth: 1.5,
        lineStyle: 1, // Dashed
        title: 'TP',
        axisLabelVisible: true,
      },
    ];
  }, [selectedSignalId, signalDetailQuery.data]);

  // Live candles for pairs with a real-time stream.
  const liveFeed = useLiveCandles(symbol, tf, LIVE_PAIRS.has(symbol));

  // History from our database + the newest closed candles from the stream,
  // keyed by candle time so a candle is never drawn twice.
  const candles: CandleData[] = useMemo(() => {
    const byTime = new Map<number, CandleData>();
    for (const c of chartQuery.data?.candles ?? []) byTime.set(Date.parse(c.time), c);
    for (const c of liveFeed.tail) byTime.set(Date.parse(c.time), c);
    return [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c);
  }, [chartQuery.data, liveFeed.tail]);
  const markers: SignalMarker[] = markersQuery.data ?? [];

  // The stream's recent candles can be shown while our own history is loading.
  const isLoading = chartQuery.isLoading && candles.length === 0;
  const hasNoData = !chartQuery.isLoading && candles.length === 0;
  const chartError = chartQuery.error as { message?: string } | null;

  // ── Filter pair groups by search ─────────────────────────────────────────
  const filteredGroups = useMemo(() => {
    const q = pairSearch.trim().toLowerCase();
    return PAIR_GROUPS.map((g) => ({
      label: g.label,
      pairs: q ? g.pairs.filter((p) => p.toLowerCase().includes(q)) : g.pairs,
    })).filter((g) => g.pairs.length > 0);
  }, [pairSearch]);

  return (
    <div className="-m-6 h-[calc(100vh-4rem)] flex flex-col bg-bg-base">
      {/* ─── CONTROL BAR (sticky 56px) ──────────────────────────────────── */}
      <div className="h-14 sticky top-0 z-30 bg-bg-surface border-b border-border-default px-4 flex items-center justify-between gap-3 select-none flex-shrink-0">
        {/* Left: pair selector + timeframe tabs */}
        <div className="flex items-center gap-3">
          {/* Pair selector dropdown */}
          <div className="relative" data-pair-dropdown>
            <button
              ref={pairButtonRef}
              onClick={() => setPairDropdownOpen((o) => !o)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-md bg-bg-elevated border border-border-default hover:border-accent-blue text-sm font-mono font-bold text-text-primary transition-colors min-w-[120px]"
            >
              <span className="truncate">{symbol}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-text-secondary transition-transform flex-shrink-0 ${
                  pairDropdownOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
            {pairDropdownOpen && (
              <div className="absolute left-0 top-full mt-1 z-50 w-72 bg-bg-surface border border-border-default rounded-lg shadow-2xl max-h-96 overflow-hidden flex flex-col">
                <div className="p-2 border-b border-border-default">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-text-secondary" />
                    <input
                      autoFocus
                      value={pairSearch}
                      onChange={(e) => setPairSearch(e.target.value)}
                      placeholder="Search pair…"
                      className="w-full bg-bg-elevated border border-border-default rounded pl-7 pr-2 py-1.5 text-xs text-text-primary focus:border-accent-blue focus:outline-none placeholder:text-text-secondary/50"
                    />
                  </div>
                </div>
                <div className="overflow-y-auto flex-1">
                  {filteredGroups.length === 0 ? (
                    <div className="p-4 text-xs text-text-secondary text-center">No pairs match.</div>
                  ) : (
                    filteredGroups.map((g) => (
                      <div key={g.label} className="py-1">
                        <div className="px-3 py-1 text-[9px] font-bold text-text-secondary uppercase tracking-wider">
                          {g.label} <span className="text-text-secondary/60">({g.pairs.length})</span>
                        </div>
                        {g.pairs.map((p) => (
                          <button
                            key={p}
                            onClick={() => {
                              setSymbol(p);
                              setPairDropdownOpen(false);
                              setPairSearch('');
                            }}
                            className={`w-full text-left px-3 py-1.5 text-xs font-mono transition-colors ${
                              p === symbol
                                ? 'bg-accent-blue/20 text-accent-blue font-bold'
                                : 'text-text-primary hover:bg-bg-elevated'
                            }`}
                          >
                            {p}
                          </button>
                        ))}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Timeframe tabs */}
          <div className="flex items-center bg-bg-elevated border border-border-default rounded-md p-0.5">
            {TIMEFRAMES.map((t) => (
              <button
                key={t.value}
                onClick={() => setTimeframe(t.value)}
                className={`px-3 py-1 text-[11px] font-bold rounded transition-colors ${
                  tf === t.value
                    ? 'bg-accent-blue text-white shadow-sm'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Right: period + signal controls */}
        <div className="flex items-center gap-2">
          <div className="flex items-center bg-bg-elevated border border-border-default rounded-md p-0.5">
            {PERIODS.map((p) => (
              <button
                key={p.value}
                onClick={() => setPeriod(p.value)}
                className={`px-2 py-1 text-[10px] font-bold rounded transition-colors ${
                  period === p.value
                    ? 'bg-bg-base text-accent-blue shadow-sm'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {LIVE_PAIRS.has(symbol) && (
            <button
              onClick={() => setBookOpen((o) => !o)}
              aria-pressed={bookOpen}
              className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-bold transition-colors ${
                bookOpen
                  ? 'border-accent-blue bg-accent-blue/15 text-accent-blue'
                  : 'border-border-default bg-bg-elevated text-text-secondary hover:text-text-primary'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" /> Order Book
            </button>
          )}

          <label className="flex items-center gap-1.5 text-xs text-text-primary cursor-pointer pl-2">
            <input
              type="checkbox"
              checked={showSignals}
              onChange={(e) => toggleSignals(e.target.checked)}
              className="rounded text-accent-blue focus:ring-accent-blue focus:ring-offset-0 h-3.5 w-3.5"
            />
            <span>Show Signals</span>
          </label>

          {showSignals && (
            <>
              <Select value={signalType} onValueChange={(v) => setSignalTypeFilter(v as typeof signalType)}>
                <SelectTrigger className="bg-bg-elevated border-border-default text-xs h-7 w-24 font-medium">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-bg-surface border-border-default text-text-primary">
                  {SIGNAL_TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value} className="text-xs">
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={strategyFilter} onValueChange={setStrategyFilterUrl}>
                <SelectTrigger className="bg-bg-elevated border-border-default text-xs h-7 w-40 font-medium">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-bg-surface border-border-default text-text-primary max-h-60">
                  <SelectItem value="all" className="text-xs">
                    All Strategies
                  </SelectItem>
                  {(strategiesData?.items ?? []).map((s) => (
                    <SelectItem key={s.id} value={s.id} className="text-xs">
                      {s.name} (V{s.version})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          )}
        </div>
      </div>

      {/* ─── CHART AREA (flex-1) ─────────────────────────────────────────── */}
      <div className="flex-1 relative flex bg-bg-base min-h-0">
        <div className="relative min-w-0 flex-1">
        <TradingChart
          candles={candles}
          markers={showSignals ? markers : []}
          priceLines={selectedSignalPriceLines}
          height={chartHeight}
          showVolume
          onCandleHover={setHoveredCandle}
          onMarkerClick={(id) => setSelectedSignalId(id)}
          isLoading={isLoading}
          timeframe={tf}
          onTimeframeChange={setTimeframe}
          liveCandle={liveFeed.live}
          showDelta={LIVE_PAIRS.has(symbol)}
        />
        {LIVE_PAIRS.has(symbol) && <LiveBadge status={liveFeed.status} live={liveFeed.live} />}
        </div>
        {bookOpen && LIVE_PAIRS.has(symbol) && (
          <OrderBookPanel symbol={symbol} onClose={() => setBookOpen(false)} />
        )}
      </div>

      {/* ─── HOVER INFO BAR (36px) ──────────────────────────────────────── */}
      <div className="h-9 bg-bg-surface border-t border-border-default px-4 flex items-center gap-3 text-[11px] font-mono text-text-secondary select-none flex-shrink-0 overflow-hidden">
        <span className="text-text-secondary/70 font-bold uppercase text-[9px] tracking-wider flex-shrink-0">
          {symbol} · {tf.toUpperCase()}
        </span>
        <div className="h-3 w-px bg-border-default flex-shrink-0" />
        {hoveredCandle ? (
          <HoverBarFields candle={hoveredCandle} />
        ) : (
          <span className="italic text-text-secondary/50">Hover over the chart to inspect candles</span>
        )}
        <div className="ml-auto flex items-center gap-3 flex-shrink-0">
          <span className="text-text-secondary/60">
            <span className="font-bold text-text-primary">{candles.length}</span> candles
          </span>
          {showSignals && (
            <span className="text-text-secondary/60">
              <span className="font-bold text-text-primary">{markers.length}</span> signals
            </span>
          )}
        </div>
      </div>

      {/* ─── SIGNAL DETAIL SHEET ────────────────────────────────────────── */}
      <Sheet
        open={!!selectedSignalId}
        onOpenChange={(o) => {
          if (!o) setSelectedSignalId(null);
        }}
      >
        <SheetContent className="bg-bg-surface border-border-default overflow-y-auto w-full sm:max-w-[440px] p-6 text-text-primary shadow-2xl">
          {signalDetailQuery.isLoading && selectedSignalId && (
            <div className="space-y-3 pt-6">
              <Skeleton className="h-6 w-3/4 bg-bg-elevated" />
              <Skeleton className="h-16 w-full bg-bg-elevated" />
              <Skeleton className="h-10 w-full bg-bg-elevated" />
            </div>
          )}

          {signalDetailQuery.data && (
            <>
              <SheetHeader className="space-y-1 mb-4">
                <div className="flex items-center gap-2 flex-wrap">
                  <SheetTitle className="text-xl font-extrabold tracking-tight text-text-primary font-mono">
                    {signalDetailQuery.data.pair}
                  </SheetTitle>
                  {signalDetailQuery.data.direction === 'long' ? (
                    <Badge
                      variant="outline"
                      className="text-[10px] py-0.5 px-2 border-accent-green/30 bg-accent-green/10 text-accent-green uppercase font-bold"
                    >
                      <TrendingUp className="w-3 h-3 mr-1" /> LONG
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="text-[10px] py-0.5 px-2 border-rose-500/30 bg-rose-500/10 text-rose-400 uppercase font-bold"
                    >
                      <TrendingDown className="w-3 h-3 mr-1" /> SHORT
                    </Badge>
                  )}
                </div>
                <SheetDescription className="text-xs text-text-secondary font-mono">
                  Triggered: {new Date(signalDetailQuery.data.triggered_at).toLocaleString()}
                </SheetDescription>
              </SheetHeader>

              <div className="space-y-4">
                {/* Price levels */}
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="bg-rose-500/10 border border-rose-500/25 p-2.5 rounded-lg text-center">
                    <span className="text-[9px] text-rose-400 font-bold uppercase tracking-wider block">
                      Stop Loss
                    </span>
                    <span className="text-sm font-mono font-bold text-rose-300">
                      {Number(signalDetailQuery.data.sl_price).toLocaleString(undefined, {
                        maximumFractionDigits: 5,
                      })}
                    </span>
                  </div>
                  <div className="bg-accent-blue/10 border border-accent-blue/25 p-2.5 rounded-lg text-center">
                    <span className="text-[9px] text-accent-blue font-bold uppercase tracking-wider block">
                      Entry
                    </span>
                    <span className="text-sm font-mono font-bold text-accent-blue">
                      {Number(signalDetailQuery.data.entry_price).toLocaleString(undefined, {
                        maximumFractionDigits: 5,
                      })}
                    </span>
                  </div>
                  <div className="bg-accent-green/10 border border-accent-green/25 p-2.5 rounded-lg text-center">
                    <span className="text-[9px] text-accent-green font-bold uppercase tracking-wider block">
                      Take Profit
                    </span>
                    <span className="text-sm font-mono font-bold text-accent-green">
                      {Number(signalDetailQuery.data.tp_price).toLocaleString(undefined, {
                        maximumFractionDigits: 5,
                      })}
                    </span>
                  </div>
                </div>

                {/* Meta tags */}
                <div className="flex items-center gap-2 text-xs flex-wrap">
                  <Badge
                    variant="outline"
                    className="text-[10px] py-0.5 px-2 border-border-default text-text-secondary bg-bg-elevated capitalize"
                  >
                    {signalDetailQuery.data.type}
                  </Badge>
                  <Badge
                    variant="outline"
                    className="text-[10px] py-0.5 px-2 border-border-default text-text-secondary bg-bg-elevated"
                  >
                    {signalDetailQuery.data.status}
                  </Badge>
                  {signalDetailQuery.data.outcome && (
                    <Badge
                      variant="outline"
                      className="text-[10px] py-0.5 px-2 border-border-default text-text-secondary bg-bg-elevated capitalize"
                    >
                      {signalDetailQuery.data.outcome.replace('_', ' ')}
                    </Badge>
                  )}
                </div>

                {/* RR */}
                <div className="bg-bg-elevated/40 border border-border-default/50 p-3 rounded-xl text-center">
                  <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block">
                    Planned RR
                  </span>
                  <span className="text-lg font-mono font-black text-text-primary">
                    1:{Number(signalDetailQuery.data.planned_rr ?? 0).toFixed(1)}
                  </span>
                </div>

                {/* AI Confidence */}
                {signalDetailQuery.data.ai_confidence != null && (
                  <div className="bg-bg-elevated/40 border border-border-default/50 p-3 rounded-xl">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider">
                        AI Confidence
                      </span>
                      <span className="text-sm font-mono font-black text-text-primary">
                        {Math.round(Number(signalDetailQuery.data.ai_confidence))}%
                      </span>
                    </div>
                  </div>
                )}

                {/* Open in Signal Feed */}
                <Link
                  href="/signals"
                  onClick={() => setSelectedSignalId(null)}
                  className="flex items-center justify-center gap-1.5 w-full py-2 rounded-md border border-border-default bg-bg-elevated hover:bg-bg-base text-accent-blue text-xs font-semibold transition-colors"
                >
                  Open in Signal Feed <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function HoverBarFields({ candle }: { candle: CandleData }) {
  const isUp = candle.close >= candle.open;
  const tone = isUp ? 'text-accent-green' : 'text-accent-orange';
  const time = new Date(candle.time);
  const fmtPrice = (n: number) =>
    n.toLocaleString(undefined, { maximumFractionDigits: 5 });
  const fmtVol = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

  return (
    <>
      <span className="flex-shrink-0">
        <span className="text-text-secondary/60">T: </span>
        <span className="text-text-primary">{time.toLocaleString()}</span>
      </span>
      <span className="flex-shrink-0">
        <span className="text-text-secondary/60">O: </span>
        <span className={tone}>{fmtPrice(candle.open)}</span>
      </span>
      <span className="flex-shrink-0">
        <span className="text-text-secondary/60">H: </span>
        <span className={tone}>{fmtPrice(candle.high)}</span>
      </span>
      <span className="flex-shrink-0">
        <span className="text-text-secondary/60">L: </span>
        <span className={tone}>{fmtPrice(candle.low)}</span>
      </span>
      <span className="flex-shrink-0">
        <span className="text-text-secondary/60">C: </span>
        <span className={tone}>{fmtPrice(candle.close)}</span>
      </span>
      <span className="flex-shrink-0">
        <span className="text-text-secondary/60">Vol: </span>
        <span className="text-text-primary">{fmtVol(candle.volume)}</span>
      </span>
      {candle.delta != null && (
        <span className="flex-shrink-0">
          <span className="text-text-secondary/60">Delta: </span>
          <span className={candle.delta >= 0 ? 'text-accent-green' : 'text-accent-orange'}>
            {candle.delta >= 0 ? '+' : ''}
            {fmtVol(candle.delta)}
          </span>
        </span>
      )}
    </>
  );
}
