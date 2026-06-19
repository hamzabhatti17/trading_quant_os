'use client';

import React, { useState, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useStrategies } from '@/hooks/use-strategies';
import {
  useAnalyticsOverview,
  useAnalyticsSessions,
  useAnalyticsPairs,
  useAnalyticsMonthly,
  type AnalyticsPeriod,
} from '@/hooks/use-analytics';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  BarChart3,
  TrendingUp,
  TrendingDown,
  Target,
  Activity,
  Search,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  AlertCircle,
  Crosshair,
  Clock,
  SkipForward,
} from 'lucide-react';

// ─── Dynamic Recharts imports (SSR disabled) ─────────────────────────────────

const BarChart = dynamic(
  () => import('recharts').then((m) => m.BarChart),
  { ssr: false }
);
const Bar = dynamic(() => import('recharts').then((m) => m.Bar), { ssr: false });
const XAxis = dynamic(() => import('recharts').then((m) => m.XAxis), { ssr: false });
const YAxis = dynamic(() => import('recharts').then((m) => m.YAxis), { ssr: false });
const CartesianGrid = dynamic(() => import('recharts').then((m) => m.CartesianGrid), { ssr: false });
const Tooltip = dynamic(() => import('recharts').then((m) => m.Tooltip), { ssr: false });
const Legend = dynamic(() => import('recharts').then((m) => m.Legend), { ssr: false });
const ResponsiveContainer = dynamic(
  () => import('recharts').then((m) => m.ResponsiveContainer),
  { ssr: false }
);
const RadarChart = dynamic(() => import('recharts').then((m) => m.RadarChart), { ssr: false });
const Radar = dynamic(() => import('recharts').then((m) => m.Radar), { ssr: false });
const PolarGrid = dynamic(() => import('recharts').then((m) => m.PolarGrid), { ssr: false });
const PolarAngleAxis = dynamic(() => import('recharts').then((m) => m.PolarAngleAxis), { ssr: false });
const PolarRadiusAxis = dynamic(() => import('recharts').then((m) => m.PolarRadiusAxis), { ssr: false });

// ─── Constants ───────────────────────────────────────────────────────────────

const PERIODS: { label: string; value: AnalyticsPeriod }[] = [
  { label: '30D', value: '30' },
  { label: '90D', value: '90' },
  { label: '1Y', value: '365' },
  { label: 'All Time', value: 'all' },
];

const CHART_COLORS = {
  blue: '#58A6FF',
  green: '#3FB950',
  orange: '#F78166',
  yellow: '#E3B341',
  purple: '#A371F7',
  teal: '#2DD4BF',
};

const TOOLTIP_STYLE = {
  backgroundColor: '#161B22',
  border: '1px solid #30363D',
  borderRadius: '8px',
  color: '#F0F6FC',
  fontSize: '12px',
};

const MIN_SIGNALS_FOR_CHARTS = 5;

// ─── Helper components ───────────────────────────────────────────────────────

function MetricCard({
  label,
  value,
  sub,
  color = 'text-text-primary',
  loading = false,
}: {
  label: string;
  value: string;
  sub?: string;
  color?: string;
  loading?: boolean;
}) {
  if (loading) {
    return (
      <div className="bg-bg-surface border border-border-default rounded-xl p-4 space-y-2">
        <Skeleton className="h-3 w-24 bg-bg-elevated" />
        <Skeleton className="h-8 w-16 bg-bg-elevated" />
        <Skeleton className="h-3 w-20 bg-bg-elevated" />
      </div>
    );
  }
  return (
    <div className="bg-bg-surface border border-border-default rounded-xl p-4 space-y-1 hover:border-accent-blue/40 transition-colors">
      <span className="text-[10px] font-bold text-text-secondary uppercase tracking-wider block">{label}</span>
      <span className={`text-2xl font-black font-mono ${color}`}>{value}</span>
      {sub && <span className="text-[10px] text-text-secondary block">{sub}</span>}
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-10 text-center gap-2">
      <AlertCircle className="w-8 h-8 text-text-secondary/30" />
      <p className="text-sm text-text-secondary">{message}</p>
      <p className="text-xs text-text-secondary/50">Need at least {MIN_SIGNALS_FOR_CHARTS} signals to display this chart.</p>
    </div>
  );
}

function SectionCard({
  title,
  icon: Icon,
  children,
  className = '',
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`bg-bg-surface border border-border-default rounded-2xl p-5 space-y-4 ${className}`}>
      <div className="flex items-center gap-2">
        <Icon className="w-4 h-4 text-accent-blue" />
        <h2 className="text-sm font-bold text-text-primary">{title}</h2>
      </div>
      {children}
    </div>
  );
}

function fmt(n: number, decimals = 2): string {
  return n.toFixed(decimals);
}
function fmtPct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}
function fmtRR(n: number): string {
  return `${n.toFixed(2)}R`;
}

// ─── Main Page ───────────────────────────────────────────────────────────────

export default function AnalyticsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // Period from URL or default to 30D
  const periodParam = (searchParams.get('period') as AnalyticsPeriod) || '30';
  const [period, setPeriodState] = useState<AnalyticsPeriod>(periodParam);
  const [strategyId, setStrategyId] = useState<string>('ALL');
  const [focusPair, setFocusPair] = useState<string | null>(null);
  const [pairSearch, setPairSearch] = useState('');
  const [pairSort, setPairSort] = useState<{ col: string; dir: 'asc' | 'desc' }>({ col: 'count', dir: 'desc' });

  const setPeriod = useCallback((p: AnalyticsPeriod) => {
    setPeriodState(p);
    const params = new URLSearchParams(searchParams.toString());
    params.set('period', p);
    router.replace(`?${params.toString()}`, { scroll: false });
  }, [router, searchParams]);

  const apiStrategyId = strategyId !== 'ALL' ? strategyId : undefined;
  const _apiPair = focusPair || undefined;

  // Data hooks
  const { data: strategiesData } = useStrategies({ limit: 100 });
  const strategiesList = strategiesData?.items || [];

  const { data: overview, isLoading: overviewLoading } = useAnalyticsOverview(period, apiStrategyId);
  const { data: sessions, isLoading: sessionsLoading } = useAnalyticsSessions(period, apiStrategyId);
  const { data: pairs, isLoading: pairsLoading } = useAnalyticsPairs(period, apiStrategyId);
  const { data: monthly, isLoading: monthlyLoading } = useAnalyticsMonthly(period, apiStrategyId);

  // Filtered pairs
  const filteredPairs = useMemo(() => {
    let list = pairs || [];
    if (focusPair) list = list.filter((p) => p.pair === focusPair);
    if (pairSearch) list = list.filter((p) => p.pair.toLowerCase().includes(pairSearch.toLowerCase()));
    return [...list].sort((a, b) => {
      const aVal = (a as unknown as Record<string, unknown>)[pairSort.col] as number;
      const bVal = (b as unknown as Record<string, unknown>)[pairSort.col] as number;
      return pairSort.dir === 'asc' ? aVal - bVal : bVal - aVal;
    });
  }, [pairs, focusPair, pairSearch, pairSort]);

  // R-factor bar chart data — bucket planned RR into ranges
  const rFactorData = useMemo(() => {
    if (!pairs || pairs.length === 0) return [];
    const buckets = [
      { label: 'Planned ≥4R', min: 4, max: Infinity },
      { label: 'Planned 3-4R', min: 3, max: 4 },
      { label: 'Planned 2-3R', min: 2, max: 3 },
    ];
    return buckets.map((b) => {
      const inBucket = pairs.filter((p) => p.avg_planned_rr >= b.min && p.avg_planned_rr < b.max);
      const count = inBucket.reduce((s, p) => s + p.count, 0);
      const avgActual = inBucket.length > 0
        ? inBucket.reduce((s, p) => s + p.avg_actual_rr * p.count, 0) / Math.max(1, count)
        : 0;
      return { label: b.label, count, avgActual: parseFloat(avgActual.toFixed(2)) };
    });
  }, [pairs]);

  // Radar chart data
  const radarData = useMemo(() => {
    const sessionAvg = sessions && sessions.length > 0
      ? sessions.reduce((s, x) => s + x.r_capture, 0) / sessions.length
      : 0;
    const pairAvg = pairs && pairs.length > 0
      ? pairs.reduce((s, x) => s + x.r_capture, 0) / pairs.length
      : 0;
    const overall = overview?.r_capture_rate || 0;
    return [
      { subject: 'By Session', value: parseFloat((sessionAvg * 100).toFixed(1)) },
      { subject: 'By Pair', value: parseFloat((pairAvg * 100).toFixed(1)) },
      { subject: 'Overall', value: parseFloat((overall * 100).toFixed(1)) },
    ];
  }, [sessions, pairs, overview]);

  // Best session (highest r_capture)
  const bestSession = useMemo(() => {
    if (!sessions || sessions.length === 0) return null;
    return sessions.reduce((best, s) => s.r_capture > best.r_capture ? s : best, sessions[0]!);
  }, [sessions]);

  const worstSession = useMemo(() => {
    if (!sessions || sessions.length === 0) return null;
    return sessions.reduce((worst, s) => s.r_capture < worst.r_capture ? s : worst, sessions[0]!);
  }, [sessions]);

  const handlePairSort = (col: string) => {
    setPairSort((prev) => ({
      col,
      dir: prev.col === col && prev.dir === 'desc' ? 'asc' : 'desc',
    }));
  };

  const SortIcon = ({ col }: { col: string }) => {
    if (pairSort.col !== col) return <ArrowUpDown className="w-3 h-3 text-text-secondary/50" />;
    return pairSort.dir === 'asc'
      ? <ArrowUp className="w-3 h-3 text-accent-blue" />
      : <ArrowDown className="w-3 h-3 text-accent-blue" />;
  };

  return (
    <div className="space-y-6">

      {/* ── HEADER ─────────────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-text-primary flex items-center gap-3">
            <BarChart3 className="w-8 h-8 text-accent-blue" />
            Analytics
          </h1>
          <p className="text-sm text-text-secondary mt-1">
            Comprehensive performance view across all strategies with R-factor breakdown and session/pair analysis.
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          {/* Period selector */}
          <div className="flex items-center bg-bg-surface border border-border-default rounded-lg p-1 gap-1">
            {PERIODS.map((p) => (
              <button
                key={p.value}
                onClick={() => setPeriod(p.value)}
                className={`px-3 py-1.5 rounded text-xs font-bold transition-all ${
                  period === p.value
                    ? 'bg-accent-blue text-bg-base shadow-sm'
                    : 'text-text-secondary hover:text-text-primary hover:bg-bg-elevated'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Strategy filter */}
          <Select value={strategyId} onValueChange={setStrategyId}>
            <SelectTrigger className="bg-bg-surface border-border-default text-text-primary h-9 text-xs w-48">
              <SelectValue placeholder="All Strategies" />
            </SelectTrigger>
            <SelectContent className="bg-bg-surface border-border-default text-text-primary">
              <SelectItem value="ALL" className="text-xs">All Strategies</SelectItem>
              {strategiesList.map((s) => (
                <SelectItem key={s.id} value={s.id} className="text-xs">{s.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Focus pair badge */}
          {focusPair && (
            <Badge
              variant="outline"
              className="bg-accent-blue/10 border-accent-blue/30 text-accent-blue text-xs cursor-pointer hover:bg-accent-blue/20"
              onClick={() => setFocusPair(null)}
            >
              Focus: {focusPair} ✕
            </Badge>
          )}
        </div>
      </div>

      {/* ── ROW 1: PERFORMANCE SUMMARY ─────────────────────────────────────── */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <MetricCard
          label="Total Signals"
          value={overviewLoading ? '—' : String(overview?.total ?? 0)}
          sub={overviewLoading ? '' : `${overview?.wins ?? 0}W / ${overview?.losses ?? 0}L`}
          loading={overviewLoading}
        />
        <MetricCard
          label="Win Rate"
          value={overviewLoading ? '—' : fmtPct(overview?.win_rate ?? 0)}
          color={
            (overview?.win_rate ?? 0) >= 0.55
              ? 'text-accent-green'
              : (overview?.win_rate ?? 0) >= 0.45
              ? 'text-accent-yellow'
              : 'text-accent-orange'
          }
          loading={overviewLoading}
        />
        <MetricCard
          label="Profit Factor"
          value={overviewLoading ? '—' : fmt(overview?.profit_factor ?? 0)}
          color={
            (overview?.profit_factor ?? 0) >= 1.5
              ? 'text-accent-green'
              : (overview?.profit_factor ?? 0) >= 1.0
              ? 'text-accent-yellow'
              : 'text-accent-orange'
          }
          loading={overviewLoading}
        />
        <MetricCard
          label="Avg Planned RR"
          value={overviewLoading ? '—' : fmtRR(overview?.avg_planned_rr ?? 0)}
          loading={overviewLoading}
        />
        <MetricCard
          label="Avg Actual RR"
          value={overviewLoading ? '—' : fmtRR(overview?.avg_actual_rr ?? 0)}
          color={
            (overview?.avg_actual_rr ?? 0) >= (overview?.avg_planned_rr ?? 0) * 0.8
              ? 'text-accent-green'
              : 'text-accent-orange'
          }
          loading={overviewLoading}
        />
        <MetricCard
          label="R-Capture Rate"
          value={overviewLoading ? '—' : fmtPct(overview?.r_capture_rate ?? 0)}
          color={
            (overview?.r_capture_rate ?? 0) >= 0.75
              ? 'text-accent-green'
              : (overview?.r_capture_rate ?? 0) >= 0.5
              ? 'text-accent-yellow'
              : 'text-accent-orange'
          }
          sub={overviewLoading ? '' : `${fmtRR(overview?.missed_r_total ?? 0)} missed total`}
          loading={overviewLoading}
        />
      </div>

      {/* ── ROW 2: R-FACTOR DEEP DIVE ──────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">

        {/* R-Factor Bar Chart */}
        <SectionCard title="R-Factor Delivery by Planned RR Bucket" icon={Target}>
          {pairsLoading ? (
            <Skeleton className="h-52 w-full bg-bg-elevated" />
          ) : !pairs || pairs.length < MIN_SIGNALS_FOR_CHARTS ? (
            <EmptyState message="Not enough data for R-factor analysis" />
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={rFactorData} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#30363D" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#8B949E', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#8B949E', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: 'rgba(88,166,255,0.05)' }} />
                  <Legend wrapperStyle={{ fontSize: '11px', color: '#8B949E' }} />
                  <Bar dataKey="count" name="Signal Count" fill={CHART_COLORS.blue} radius={[3, 3, 0, 0]} />
                  <Bar dataKey="avgActual" name="Avg Actual R" fill={CHART_COLORS.green} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          <p className="text-[10px] text-text-secondary/60 italic">
            Shows whether high-planned-RR signals actually deliver proportional actual R.
          </p>
        </SectionCard>

        {/* R-Capture Radar Chart */}
        <SectionCard title="R-Capture Rate by Category" icon={Activity}>
          {sessionsLoading || pairsLoading || overviewLoading ? (
            <Skeleton className="h-52 w-full bg-bg-elevated" />
          ) : (overview?.total ?? 0) < MIN_SIGNALS_FOR_CHARTS ? (
            <EmptyState message="Not enough data for radar analysis" />
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={radarData} margin={{ top: 4, right: 20, left: 20, bottom: 4 }}>
                  <PolarGrid stroke="#30363D" />
                  <PolarAngleAxis dataKey="subject" tick={{ fill: '#8B949E', fontSize: 11 }} />
                  <PolarRadiusAxis angle={30} domain={[0, 100]} tick={{ fill: '#8B949E', fontSize: 9 }} />
                  <Radar
                    name="R-Capture %"
                    dataKey="value"
                    stroke={CHART_COLORS.blue}
                    fill={CHART_COLORS.blue}
                    fillOpacity={0.2}
                  />
                  <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v: unknown) => [`${v}%`, 'R-Capture']} />
                </RadarChart>
              </ResponsiveContainer>
            </div>
          )}
          <p className="text-[10px] text-text-secondary/60 italic">
            Where you capture most vs least of your planned R across different dimensions.
          </p>
        </SectionCard>
      </div>

      {/* ── ROW 3: SESSION BREAKDOWN TABLE ─────────────────────────────────── */}
      <SectionCard title="Session Breakdown" icon={Clock}>
        {sessionsLoading ? (
          <div className="space-y-2">
            {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-10 w-full bg-bg-elevated" />)}
          </div>
        ) : !sessions || sessions.length === 0 ? (
          <EmptyState message="No session data available yet" />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-border-default hover:bg-transparent">
                  {['Session', 'Signals', 'Win Rate', 'Avg Planned RR', 'Avg Actual RR', 'R-Capture', 'Best Pair'].map((h) => (
                    <TableHead key={h} className="text-text-secondary text-[10px] font-bold uppercase tracking-wider px-3 py-2">
                      {h}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {sessions.map((s) => {
                  const isBest = bestSession?.session === s.session;
                  const isWorst = worstSession?.session === s.session && sessions.length > 1;
                  return (
                    <TableRow
                      key={s.session}
                      className={`border-border-default/50 transition-colors ${
                        isBest
                          ? 'bg-accent-green/5 border-l-2 border-l-accent-green'
                          : isWorst
                          ? 'bg-accent-orange/5 border-l-2 border-l-accent-orange'
                          : 'hover:bg-bg-elevated/30'
                      }`}
                    >
                      <TableCell className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-text-primary capitalize text-sm">{s.session}</span>
                          {isBest && <Badge className="text-[9px] bg-accent-green/15 text-accent-green border-accent-green/30 py-0 px-1.5">Best</Badge>}
                          {isWorst && <Badge className="text-[9px] bg-accent-orange/15 text-accent-orange border-accent-orange/30 py-0 px-1.5">Worst</Badge>}
                        </div>
                      </TableCell>
                      <TableCell className="px-3 py-2.5 font-mono text-sm text-text-primary">{s.count}</TableCell>
                      <TableCell className="px-3 py-2.5">
                        <span className={`font-mono font-bold text-sm ${s.win_rate >= 0.55 ? 'text-accent-green' : s.win_rate >= 0.45 ? 'text-accent-yellow' : 'text-accent-orange'}`}>
                          {fmtPct(s.win_rate)}
                        </span>
                      </TableCell>
                      <TableCell className="px-3 py-2.5 font-mono text-sm text-text-secondary">{fmtRR(s.avg_planned_rr)}</TableCell>
                      <TableCell className="px-3 py-2.5 font-mono text-sm text-text-primary">{fmtRR(s.avg_actual_rr)}</TableCell>
                      <TableCell className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="w-16 h-1.5 bg-bg-elevated rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${s.r_capture >= 0.75 ? 'bg-accent-green' : s.r_capture >= 0.5 ? 'bg-accent-yellow' : 'bg-accent-orange'}`}
                              style={{ width: `${Math.min(100, s.r_capture * 100)}%` }}
                            />
                          </div>
                          <span className="font-mono text-xs text-text-primary">{fmtPct(s.r_capture)}</span>
                        </div>
                      </TableCell>
                      <TableCell className="px-3 py-2.5 text-xs text-text-secondary">—</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>

      {/* ── ROW 4: PAIR PERFORMANCE TABLE ──────────────────────────────────── */}
      <SectionCard title="Pair Performance" icon={TrendingUp}>
        {/* Search + focus clear */}
        <div className="flex items-center gap-3">
          <div className="relative flex-1 max-w-xs">
            <Search className="absolute left-3 top-2.5 w-3.5 h-3.5 text-text-secondary" />
            <input
              type="text"
              placeholder="Search pair..."
              value={pairSearch}
              onChange={(e) => setPairSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-2 bg-bg-elevated border border-border-default rounded-lg text-xs text-text-primary focus:border-accent-blue focus:outline-none placeholder-text-secondary/50"
            />
          </div>
          {focusPair && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setFocusPair(null)}
              className="border-accent-blue/30 text-accent-blue hover:bg-accent-blue/10 text-xs h-8"
            >
              Clear Focus
            </Button>
          )}
        </div>

        {pairsLoading ? (
          <div className="space-y-2">
            {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-10 w-full bg-bg-elevated" />)}
          </div>
        ) : filteredPairs.length === 0 ? (
          <EmptyState message="No pair data available yet" />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-border-default hover:bg-transparent">
                  {[
                    { label: 'Pair', col: 'pair' },
                    { label: 'Asset', col: 'asset_class' },
                    { label: 'Signals', col: 'count' },
                    { label: 'Win Rate', col: 'win_rate' },
                    { label: 'Avg RR', col: 'avg_actual_rr' },
                    { label: 'R-Capture', col: 'r_capture' },
                    { label: 'Actions', col: '' },
                  ].map(({ label, col }) => (
                    <TableHead
                      key={label}
                      className={`text-text-secondary text-[10px] font-bold uppercase tracking-wider px-3 py-2 ${col ? 'cursor-pointer hover:text-text-primary select-none' : ''}`}
                      onClick={() => col && handlePairSort(col)}
                    >
                      <div className="flex items-center gap-1">
                        {label}
                        {col && <SortIcon col={col} />}
                      </div>
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredPairs.map((p) => (
                  <TableRow
                    key={p.pair}
                    className={`border-border-default/50 hover:bg-bg-elevated/30 transition-colors ${focusPair === p.pair ? 'bg-accent-blue/5 border-l-2 border-l-accent-blue' : ''}`}
                  >
                    <TableCell className="px-3 py-2.5 font-bold text-text-primary text-sm">{p.pair}</TableCell>
                    <TableCell className="px-3 py-2.5">
                      <Badge variant="outline" className="text-[9px] capitalize bg-bg-elevated border-border-default text-text-secondary py-0 px-1.5">
                        {p.asset_class}
                      </Badge>
                    </TableCell>
                    <TableCell className="px-3 py-2.5 font-mono text-sm text-text-primary">{p.count}</TableCell>
                    <TableCell className="px-3 py-2.5">
                      <span className={`font-mono font-bold text-sm ${p.win_rate >= 0.55 ? 'text-accent-green' : p.win_rate >= 0.45 ? 'text-accent-yellow' : 'text-accent-orange'}`}>
                        {fmtPct(p.win_rate)}
                      </span>
                    </TableCell>
                    <TableCell className="px-3 py-2.5 font-mono text-sm text-text-primary">{fmtRR(p.avg_actual_rr)}</TableCell>
                    <TableCell className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <div className="w-14 h-1.5 bg-bg-elevated rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${p.r_capture >= 0.75 ? 'bg-accent-green' : p.r_capture >= 0.5 ? 'bg-accent-yellow' : 'bg-accent-orange'}`}
                            style={{ width: `${Math.min(100, p.r_capture * 100)}%` }}
                          />
                        </div>
                        <span className="font-mono text-xs text-text-primary">{fmtPct(p.r_capture)}</span>
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-2.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setFocusPair(focusPair === p.pair ? null : p.pair)}
                        className={`text-[10px] h-6 px-2 ${focusPair === p.pair ? 'border-accent-blue/50 text-accent-blue bg-accent-blue/10' : 'border-border-default text-text-secondary hover:text-text-primary hover:bg-bg-elevated'}`}
                      >
                        <Crosshair className="w-3 h-3 mr-1" />
                        {focusPair === p.pair ? 'Unfocus' : 'Focus'}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>

      {/* ── ROW 5: BEHAVIORAL PATTERNS ─────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">

        {/* Exit Behavior */}
        <SectionCard title="Exit Behavior" icon={TrendingDown}>
          {overviewLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-16 w-full bg-bg-elevated" />
              <Skeleton className="h-10 w-full bg-bg-elevated" />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-bg-elevated/50 border border-border-default/50 rounded-xl p-3 text-center space-y-1">
                  <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block">Total Early Exits</span>
                  <span className="text-2xl font-black font-mono text-accent-orange">{overview?.early_exit_count ?? 0}</span>
                </div>
                <div className="bg-bg-elevated/50 border border-border-default/50 rounded-xl p-3 text-center space-y-1">
                  <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block">Exit Accuracy</span>
                  <span className={`text-2xl font-black font-mono ${(overview?.early_exit_accuracy ?? 0) >= 0.6 ? 'text-accent-green' : (overview?.early_exit_accuracy ?? 0) >= 0.4 ? 'text-accent-yellow' : 'text-accent-orange'}`}>
                    {fmtPct(overview?.early_exit_accuracy ?? 0)}
                  </span>
                </div>
              </div>

              {(overview?.avg_actual_rr ?? 0) > 0 && (overview?.avg_max_favorable_r ?? 0) > 0 ? (
                <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 space-y-1">
                  <p className="text-xs text-amber-400 font-medium leading-relaxed">
                    You exit at <span className="font-bold">{fmtRR(overview?.avg_actual_rr ?? 0)}</span> but price typically
                    goes to <span className="font-bold">{fmtRR(overview?.avg_max_favorable_r ?? 0)}</span> — you&apos;re
                    leaving <span className="font-bold">{fmtRR(overview?.missed_r_per_trade ?? 0)}</span> per exit on the table.
                  </p>
                </div>
              ) : (
                <div className="bg-bg-elevated/30 border border-border-default/40 rounded-xl p-3">
                  <p className="text-xs text-text-secondary/60 italic text-center">
                    Exit behavior insights will appear once early exit data is available.
                  </p>
                </div>
              )}
            </div>
          )}
        </SectionCard>

        {/* Skip Behavior */}
        <SectionCard title="Skip Behavior" icon={SkipForward}>
          {overviewLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-16 w-full bg-bg-elevated" />
              <Skeleton className="h-10 w-full bg-bg-elevated" />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-bg-elevated/50 border border-border-default/50 rounded-xl p-3 text-center space-y-1">
                  <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block">Total Skips</span>
                  <span className="text-2xl font-black font-mono text-accent-yellow">{overview?.skip_count ?? 0}</span>
                </div>
                <div className="bg-bg-elevated/50 border border-border-default/50 rounded-xl p-3 text-center space-y-1">
                  <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block">Skip Accuracy</span>
                  <span className={`text-2xl font-black font-mono ${(overview?.skip_accuracy ?? 0) >= 0.6 ? 'text-accent-green' : (overview?.skip_accuracy ?? 0) >= 0.4 ? 'text-accent-yellow' : 'text-accent-orange'}`}>
                    {fmtPct(overview?.skip_accuracy ?? 0)}
                  </span>
                </div>
              </div>

              {(overview?.skip_count ?? 0) > 0 ? (
                <div className="bg-rose-500/10 border border-rose-500/20 rounded-xl p-3 space-y-1">
                  <p className="text-xs text-rose-400 font-medium leading-relaxed">
                    You&apos;ve skipped <span className="font-bold">{overview?.skip_count ?? 0}</span> signals.
                    {(overview?.skip_accuracy ?? 0) < 0.5 && (
                      <> More than half were valid trades — equivalent to{' '}
                        <span className="font-bold">{fmtRR((overview?.skip_count ?? 0) * (overview?.avg_planned_rr ?? 0) * (1 - (overview?.skip_accuracy ?? 0)))}</span> missed.
                      </>
                    )}
                    {(overview?.skip_accuracy ?? 0) >= 0.5 && (
                      <> Your skip decisions are accurate — you&apos;re correctly avoiding bad setups.</>
                    )}
                  </p>
                </div>
              ) : (
                <div className="bg-bg-elevated/30 border border-border-default/40 rounded-xl p-3">
                  <p className="text-xs text-text-secondary/60 italic text-center">
                    Skip behavior insights will appear once skip data is available.
                  </p>
                </div>
              )}
            </div>
          )}
        </SectionCard>
      </div>

      {/* ── ROW 6: MONTHLY PERFORMANCE HEATMAP ─────────────────────────────── */}
      <SectionCard title="Monthly Performance Heatmap" icon={BarChart3}>
        {monthlyLoading ? (
          <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2">
            {[...Array(12)].map((_, i) => <Skeleton key={i} className="h-14 w-full bg-bg-elevated rounded-lg" />)}
          </div>
        ) : !monthly || monthly.length === 0 ? (
          <EmptyState message="No monthly data available yet" />
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
              {monthly.map((m) => {
                const isGreen = m.win_rate >= 0.5 && m.total > 0;
                const isRed = m.win_rate < 0.5 && m.total > 0;
                const intensity = m.total > 0 ? Math.min(1, m.total / 20) : 0;

                return (
                  <button
                    key={m.label}
                    onClick={() => {
                      // Navigate to signals filtered to this month
                      const start = new Date(m.year, m.month - 1, 1);
                      const end = new Date(m.year, m.month, 0);
                      const dateFrom = start.toISOString().split('T')[0];
                      const dateTo = end.toISOString().split('T')[0];
                      router.push(`/signals?date_from=${dateFrom}&date_to=${dateTo}`);
                    }}
                    className={`relative p-2.5 rounded-lg border text-center transition-all hover:scale-105 hover:shadow-lg ${
                      m.total === 0
                        ? 'bg-bg-elevated/30 border-border-default/30 opacity-40'
                        : isGreen
                        ? 'border-accent-green/30 hover:border-accent-green/60'
                        : 'border-accent-orange/30 hover:border-accent-orange/60'
                    }`}
                    style={{
                      backgroundColor: m.total === 0
                        ? undefined
                        : isGreen
                        ? `rgba(63, 185, 80, ${0.08 + intensity * 0.22})`
                        : `rgba(247, 129, 102, ${0.08 + intensity * 0.22})`,
                    }}
                    title={`${m.label}: ${m.wins}W / ${m.losses}L (${fmtPct(m.win_rate)} WR)`}
                  >
                    <span className="text-[9px] font-bold text-text-secondary block">{m.label}</span>
                    <span className={`text-sm font-black font-mono block mt-0.5 ${
                      m.total === 0 ? 'text-text-secondary/30' : isGreen ? 'text-accent-green' : 'text-accent-orange'
                    }`}>
                      {m.total === 0 ? '—' : fmtPct(m.win_rate)}
                    </span>
                    {m.total > 0 && (
                      <span className="text-[9px] text-text-secondary/60 block">{m.total} signals</span>
                    )}
                    {isGreen && m.total > 0 && (
                      <TrendingUp className="w-2.5 h-2.5 text-accent-green absolute top-1.5 right-1.5" />
                    )}
                    {isRed && m.total > 0 && (
                      <TrendingDown className="w-2.5 h-2.5 text-accent-orange absolute top-1.5 right-1.5" />
                    )}
                  </button>
                );
              })}
            </div>
            <p className="text-[10px] text-text-secondary/60 italic">
              Click any month to filter the signal feed to that period. Green = winning month, red = losing month. Intensity reflects signal volume.
            </p>
          </div>
        )}
      </SectionCard>

    </div>
  );
}
