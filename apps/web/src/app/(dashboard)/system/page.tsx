'use client';

import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError, get } from '@/lib/api';
import { usePaperTradingStatus } from '@/hooks/use-paper-trading-status';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Database,
  Globe,
  HardDrive,
  Info,
  KeyRound,
  Layers,
  Loader2,
  RefreshCw,
  Settings,
  Shield,
  Terminal,
  Wifi,
  XCircle,
  Zap,
} from 'lucide-react';
import { cn } from '@/lib/utils';

// ── Types ──────────────────────────────────────────────────────────────────
type HealthStatus = 'ok' | 'degraded';

interface HealthResponse {
  status: HealthStatus;
  timestamp: string;
  env: string;
  version: string;
  services: {
    database: { connected: boolean; latency_ms: number };
    redis: { connected: boolean; latency_ms: number | null };
    quant_engine: { reachable: boolean; latency_ms: number | null };
    ai: { provider: string; enabled: boolean };
  };
  data_sources: {
    binance: { configured: boolean };
    oanda: { configured: boolean };
    yfinance: { configured: boolean };
  };
}

interface QueueCount {
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  paused: number;
}

interface QueueDepth {
  name: string;
  available: boolean;
  worker_running: boolean;
  counts?: QueueCount;
  error?: string;
}

interface QueuesResponse {
  redis_connected: boolean;
  queues: QueueDepth[];
  fetched_at: string;
}

interface LogLineClient {
  timestamp: string;
  level: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';
  message: string;
  context?: Record<string, unknown>;
}

interface LogsResponse {
  count: number;
  total_buffered: number;
  lines: LogLineClient[];
}

interface EngineHealth {
  db: boolean;
  redis: boolean;
  scheduler: boolean;
}

// ── Helpers ────────────────────────────────────────────────────────────────
function StatusDot({ ok, animated }: { ok: boolean; animated?: boolean }) {
  return (
    <span
      className={cn(
        'w-2.5 h-2.5 rounded-full inline-block flex-shrink-0',
        ok ? 'bg-accent-green' : 'bg-accent-orange',
        animated && ok && 'pulse-success-dot',
        animated && !ok && 'pulse-warning-dot',
      )}
    />
  );
}

function StatusPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider',
        ok
          ? 'bg-accent-green/10 text-accent-green border border-accent-green/30'
          : 'bg-accent-orange/10 text-accent-orange border border-accent-orange/30',
      )}
    >
      <StatusDot ok={ok} />
      {label}
    </span>
  );
}

function ServiceRow({
  icon,
  name,
  description,
  ok,
  detail,
}: {
  icon: React.ReactNode;
  name: string;
  description: string;
  ok: boolean;
  detail?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 px-4 py-3.5 border-b border-border-default/50 last:border-b-0">
      <div
        className={cn(
          'w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0',
          ok
            ? 'bg-accent-green/10 text-accent-green border border-accent-green/20'
            : 'bg-accent-orange/10 text-accent-orange border border-accent-orange/30',
        )}
      >
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-text-primary">{name}</p>
        <p className="text-[11px] text-text-secondary">{description}</p>
      </div>
      {detail && <div className="text-[11px] text-text-secondary font-mono">{detail}</div>}
      <StatusPill ok={ok} label={ok ? 'Healthy' : 'Down'} />
    </div>
  );
}

function MetricCard({
  icon,
  label,
  value,
  sub,
  tone = 'default',
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
  tone?: 'default' | 'green' | 'orange' | 'red';
}) {
  const toneClass =
    tone === 'green'
      ? 'text-accent-green'
      : tone === 'orange'
        ? 'text-accent-orange'
        : tone === 'red'
          ? 'text-red-400'
          : 'text-text-primary';
  return (
    <div className="rounded-xl border border-border-default bg-bg-surface p-4 space-y-2">
      <div className="flex items-center gap-2 text-text-secondary text-xs font-medium">
        {icon}
        {label}
      </div>
      <p className={cn('text-2xl font-bold tabular-nums tracking-tight', toneClass)}>{value}</p>
      {sub && <p className="text-[11px] text-text-secondary">{sub}</p>}
    </div>
  );
}

function useHealth(refetchMs = 10_000) {
  return useQuery<HealthResponse, ApiError>({
    queryKey: ['system-health'],
    queryFn: () => get<HealthResponse>('/system/health'),
    refetchInterval: refetchMs,
    staleTime: refetchMs / 2,
    retry: 1,
  });
}

function useQueues(refetchMs = 10_000) {
  return useQuery<QueuesResponse, ApiError>({
    queryKey: ['system-queues'],
    queryFn: () => get<QueuesResponse>('/system/queues'),
    refetchInterval: refetchMs,
    staleTime: refetchMs / 2,
    retry: 1,
  });
}

function useLogs(refetchMs = 5_000) {
  return useQuery<LogsResponse, ApiError>({
    queryKey: ['system-logs'],
    queryFn: () => get<LogsResponse>('/system/logs', { limit: '20' }),
    refetchInterval: refetchMs,
    staleTime: refetchMs / 2,
    retry: 1,
  });
}

/** The quant engine's own view of its database, Redis and scheduler. */
function useEngineHealth(refetchMs = 10_000) {
  return useQuery<EngineHealth, Error>({
    queryKey: ['system-engine-health'],
    queryFn: () => get<EngineHealth>('/system/engine'),
    refetchInterval: refetchMs,
    staleTime: refetchMs / 2,
    retry: 0,
  });
}

// ── Page ───────────────────────────────────────────────────────────────────
export default function SystemHealthPage() {
  const health = useHealth(10_000);
  const queues = useQueues(10_000);
  const logs = useLogs(5_000);
  const paper = usePaperTradingStatus();
  const engine = useEngineHealth(10_000);

  const [envOpen, setEnvOpen] = useState(true);
  const [queuesOpen, setQueuesOpen] = useState(true);
  const [logsOpen, setLogsOpen] = useState(true);
  const [logFilter, setLogFilter] = useState<'all' | 'error' | 'warn' | 'info'>('all');
  const [now, setNow] = useState<Date>(new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1_000);
    return () => clearInterval(t);
  }, []);

  const h = health.data;
  const paperData = paper.data;
  const feed = paperData?.feed ?? null;
  const staleStreams = feed?.stale_streams ?? [];
  const orderFlow = paperData?.orderFlow ?? null;
  // Rows are saved every few seconds, so an older one means recording stopped.
  const orderFlowSaving =
    !!orderFlow?.last_saved && now.getTime() - Date.parse(orderFlow.last_saved) < 60_000;
  const futures = paperData?.derivatives ?? null;
  // Minute rows are written a few seconds after their minute ends.
  const futuresSaving =
    !!futures?.last_saved && now.getTime() - Date.parse(futures.last_saved) < 150_000;
  const futuresStale = futures?.stale_pairs ?? [];
  const engineDbOk = !!engine.data?.db && !!engine.data?.redis;

  // Aggregate queue totals
  const queueTotals = queues.data?.queues.reduce(
    (acc, q) => {
      if (!q.counts) return acc;
      acc.waiting += q.counts.waiting;
      acc.active += q.counts.active;
      acc.failed += q.counts.failed;
      acc.delayed += q.counts.delayed;
      return acc;
    },
    { waiting: 0, active: 0, failed: 0, delayed: 0 },
  );

  const filteredLogs = (logs.data?.lines ?? []).filter((line) => {
    if (logFilter === 'all') return true;
    return line.level === logFilter;
  });

  const formatTimestamp = (iso: string) => {
    try {
      return new Date(iso).toLocaleTimeString('en-US', { hour12: false });
    } catch {
      return iso;
    }
  };

  const formatLatency = (ms: number | null) => {
    if (ms === null || ms === undefined) return '—';
    if (ms < 0) return 'timeout';
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(2)}s`;
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text-primary tracking-tight flex items-center gap-3">
            <Settings className="w-6 h-6 text-accent-blue" />
            System Health
          </h1>
          <p className="text-sm text-text-secondary mt-1">
            Live status of API, database, Redis, quant engine, queues &amp; logs. Auto-refreshes every{' '}
            <span className="font-mono text-text-primary">10s</span> (logs every{' '}
            <span className="font-mono text-text-primary">5s</span>).
          </p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-bg-surface border border-border-default">
            {health.isFetching ? (
              <Loader2 className="w-3.5 h-3.5 text-accent-blue animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5 text-text-secondary" />
            )}
            <span className="text-xs text-text-secondary font-mono">
              Last refresh {now.toLocaleTimeString('en-US', { hour12: false })}
            </span>
          </div>
          {h ? (
            <span
              className={cn(
                'inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-sm font-bold',
                h.status === 'ok'
                  ? 'bg-accent-green/10 text-accent-green border-accent-green/30'
                  : 'bg-accent-orange/10 text-accent-orange border-accent-orange/30',
              )}
            >
              {h.status === 'ok' ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <AlertTriangle className="w-4 h-4" />
              )}
              {h.status === 'ok' ? 'All systems operational' : 'Degraded'}
            </span>
          ) : (
            <span className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-border-default text-sm text-text-secondary">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading…
            </span>
          )}
        </div>
      </div>

      {/* Top metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          icon={<Activity className="w-4 h-4 text-accent-blue" />}
          label="Environment"
          value={h ? `${h.env}` : '—'}
          sub={h?.timestamp ? `as of ${formatTimestamp(h.timestamp)}` : undefined}
        />
        <MetricCard
          icon={<Cpu className="w-4 h-4 text-accent-green" />}
          label="API"
          value={h?.version ?? '—'}
          sub={`env: ${h?.env ?? '—'}`}
          tone="green"
        />
        <MetricCard
          icon={<Zap className="w-4 h-4 text-accent-orange" />}
          label="Active Jobs"
          value={String(queueTotals?.active ?? 0)}
          sub={`${queueTotals?.waiting ?? 0} waiting · ${queueTotals?.delayed ?? 0} delayed`}
          tone={(queueTotals?.active ?? 0) > 0 ? 'orange' : 'default'}
        />
        <MetricCard
          icon={<Layers className="w-4 h-4 text-text-secondary" />}
          label="Failed Jobs"
          value={String(queueTotals?.failed ?? 0)}
          sub="across all queues"
          tone={(queueTotals?.failed ?? 0) > 0 ? 'red' : 'green'}
        />
      </div>

      {/* Services panel */}
      <div className="rounded-xl border border-border-default bg-bg-surface overflow-hidden">
        <div className="px-5 py-3.5 bg-bg-elevated border-b border-border-default flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-accent-blue" />
            <h2 className="text-sm font-bold text-text-primary uppercase tracking-wider">
              Services
            </h2>
          </div>
          <span className="text-[10px] font-mono text-text-secondary">
            Auto-refresh 10s
          </span>
        </div>
        {health.isLoading ? (
          <div className="p-8 flex items-center justify-center text-text-secondary gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span className="text-sm">Pinging services…</span>
          </div>
        ) : (
          <div>
            <ServiceRow
              icon={<Database className="w-4 h-4" />}
              name="API Server"
              description="Node.js Fastify process running this dashboard"
              ok={!!h && !health.isError}
              detail={`v${h?.version ?? '—'}`}
            />
            <ServiceRow
              icon={<Database className="w-4 h-4" />}
              name="PostgreSQL Database"
              description="Primary data store (Drizzle ORM)"
              ok={!!h?.services.database.connected}
              detail={formatLatency(h?.services.database.latency_ms ?? null)}
            />
            <ServiceRow
              icon={<HardDrive className="w-4 h-4" />}
              name="Redis Cache & Queues"
              description="Caching + BullMQ job broker"
              ok={!!h?.services.redis.connected}
              detail={formatLatency(h?.services.redis.latency_ms ?? null)}
            />
            <ServiceRow
              icon={<Globe className="w-4 h-4" />}
              name="Quant Engine"
              description="Python FastAPI service for backtests + paper trading"
              ok={!!h?.services.quant_engine.reachable}
              detail={formatLatency(h?.services.quant_engine.latency_ms ?? null)}
            />
            <ServiceRow
              icon={<Cpu className="w-4 h-4" />}
              name="Quant Engine DB"
              description="The engine's own connection to Postgres and Redis"
              ok={engineDbOk}
              detail={
                engine.isLoading
                  ? '…'
                  : engine.isError
                    ? 'engine offline'
                    : `db ${engine.data?.db ? 'ok' : 'down'} · redis ${engine.data?.redis ? 'ok' : 'down'}`
              }
            />
            <ServiceRow
              icon={<Activity className="w-4 h-4" />}
              name="Live Data Feed"
              description="Real-time Binance candles, saved to the database as they close"
              ok={!paper.isError && !!feed?.connected && staleStreams.length === 0}
              detail={
                paper.isLoading
                  ? '…'
                  : !feed || paper.isError
                    ? 'no feed'
                    : (feed.streams_live ?? 0) < (feed.streams_total ?? 0)
                      ? `catching up · ${feed.streams_live ?? 0}/${feed.streams_total ?? 0} streams`
                      : staleStreams.length > 0
                      ?`${staleStreams.length} streams behind: ${staleStreams.slice(0, 3).join(', ')}`
                      : `${feed.streams_live ?? 0}/${feed.streams_total ?? 0} streams`
              }
            />
            <ServiceRow
              icon={<Activity className="w-4 h-4" />}
              name="Order Book Recorder"
              description="Order book and buy/sell volume, saved every few seconds"
              ok={!paper.isError && !!orderFlow?.connected && orderFlowSaving}
              detail={
                paper.isLoading
                  ? '…'
                  : !orderFlow || paper.isError
                    ? 'no recorder'
                    : !orderFlow.enabled
                      ? 'switched off'
                      : !orderFlow.connected
                        ? 'reconnecting'
                        : !orderFlowSaving
                          ? 'not saving'
                          : `${orderFlow.books_live ?? 0}/${orderFlow.pairs?.length ?? 0} order books`
              }
            />
            <ServiceRow
              icon={<Activity className="w-4 h-4" />}
              name="Futures Data Recorder"
              description="Mark price, funding, open interest and liquidations. A stopped feed blocks new trades"
              ok={!paper.isError && !!futures?.connected && futuresSaving && futuresStale.length === 0}
              detail={
                paper.isLoading
                  ? '…'
                  : !futures || paper.isError
                    ? 'no recorder'
                    : !futures.enabled
                      ? 'switched off'
                      : !futures.connected
                        ? 'reconnecting'
                        : futuresStale.length > 0
                          ? `stale: ${futuresStale.join(', ')}`
                          : !futuresSaving
                            ? 'not saving'
                            : `${futures.live ?? 0}/${futures.pairs?.length ?? 0} pairs · ${futures.liquidations_seen ?? 0} liquidations`
              }
            />
            <ServiceRow
              icon={<Activity className="w-4 h-4" />}
              name="Paper Trader"
              description="Forward-testing job. Idle until a strategy is in forward testing"
              ok={!paper.isError && !paper.isLoading}
              detail={
                paper.isLoading
                  ? '…'
                  : paper.isError
                    ? 'engine offline'
                    : paperData?.running
                      ? `running · ${paperData.open_trades.length} open`
                      : 'idle'
              }
            />
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Environment */}
        <div className="rounded-xl border border-border-default bg-bg-surface overflow-hidden">
          <button
            onClick={() => setEnvOpen((o) => !o)}
            className="w-full flex items-center justify-between px-5 py-3.5 bg-bg-elevated hover:bg-bg-surface/80 transition-colors"
          >
            <div className="flex items-center gap-2">
              {envOpen ? (
                <ChevronDown className="w-4 h-4 text-text-secondary" />
              ) : (
                <ChevronRight className="w-4 h-4 text-text-secondary" />
              )}
              <Info className="w-4 h-4 text-accent-blue" />
              <h2 className="text-sm font-bold text-text-primary uppercase tracking-wider">
                Environment
              </h2>
            </div>
            <span className="text-[10px] font-mono text-text-secondary">
              {h?.env ?? '—'} · v{h?.version ?? '—'}
            </span>
          </button>
          {envOpen && h && (
            <div className="p-5 space-y-3 text-xs">
              <EnvRow label="NODE_ENV" value={h.env} />
              <EnvRow label="API Version" value={h.version} />
              <EnvRow
                label="AI Provider"
                value={`${h.services.ai.provider}${h.services.ai.enabled ? '' : ' (disabled)'}`}
              />
              <hr className="border-border-default/50" />
              <p className="text-[10px] uppercase tracking-wider text-text-secondary font-semibold">
                Data Sources
              </p>
              <DataSourceRow
                icon={<KeyRound className="w-3.5 h-3.5" />}
                name="Binance"
                configured={h.data_sources.binance.configured}
              />
              <DataSourceRow
                icon={<KeyRound className="w-3.5 h-3.5" />}
                name="OANDA"
                configured={h.data_sources.oanda.configured}
                note={!h.data_sources.oanda.configured ? 'OANDA_API_KEY missing' : undefined}
              />
              <DataSourceRow
                icon={<KeyRound className="w-3.5 h-3.5" />}
                name="yfinance"
                configured={h.data_sources.yfinance.configured}
              />
            </div>
          )}
        </div>

        {/* Queue status */}
        <div className="rounded-xl border border-border-default bg-bg-surface overflow-hidden">
          <button
            onClick={() => setQueuesOpen((o) => !o)}
            className="w-full flex items-center justify-between px-5 py-3.5 bg-bg-elevated hover:bg-bg-surface/80 transition-colors"
          >
            <div className="flex items-center gap-2">
              {queuesOpen ? (
                <ChevronDown className="w-4 h-4 text-text-secondary" />
              ) : (
                <ChevronRight className="w-4 h-4 text-text-secondary" />
              )}
              <Layers className="w-4 h-4 text-accent-blue" />
              <h2 className="text-sm font-bold text-text-primary uppercase tracking-wider">
                BullMQ Queues
              </h2>
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-bg-base text-text-secondary border border-border-default font-mono">
                {(queues.data?.queues ?? []).length}
              </span>
            </div>
            <span className="text-[10px] font-mono text-text-secondary">
              {queues.data?.redis_connected ? 'redis ✓' : 'redis ✗'}
            </span>
          </button>
          {queuesOpen && (
            <div className="overflow-x-auto">
              {queues.isLoading ? (
                <div className="p-6 flex items-center justify-center text-text-secondary gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span className="text-sm">Reading queue depths…</span>
                </div>
              ) : !queues.data?.redis_connected ? (
                <div className="p-6 text-center text-text-secondary text-sm">
                  <Wifi className="w-5 h-5 mx-auto mb-2 text-text-secondary/40" />
                  Redis is offline — queues are unavailable.
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border-default text-text-secondary">
                      <th className="px-4 py-2 text-left font-semibold">Queue</th>
                      <th className="px-2 py-2 text-left font-semibold">Worker</th>
                      <th className="px-2 py-2 text-right font-semibold">Wait</th>
                      <th className="px-2 py-2 text-right font-semibold">Active</th>
                      <th className="px-2 py-2 text-right font-semibold">Delayed</th>
                      <th className="px-2 py-2 text-right font-semibold">Done</th>
                      <th className="px-2 py-2 text-right font-semibold">Failed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {queues.data?.queues.map((q) => (
                      <tr
                        key={q.name}
                        className="border-b border-border-default/40 last:border-b-0"
                      >
                        <td className="px-4 py-2 font-mono font-semibold text-text-primary">
                          {q.name}
                        </td>
                        <td className={cn('px-2 py-2', q.worker_running ? 'text-accent-green' : 'text-red-400 font-semibold')}>
                          {q.worker_running ? 'running' : 'stopped'}
                        </td>
                        {q.counts ? (
                          <>
                            <td className={cn('px-2 py-2 text-right tabular-nums', q.counts.waiting > 0 ? 'text-accent-blue font-semibold' : 'text-text-secondary')}>
                              {q.counts.waiting}
                            </td>
                            <td className={cn('px-2 py-2 text-right tabular-nums', q.counts.active > 0 ? 'text-accent-orange font-semibold' : 'text-text-secondary')}>
                              {q.counts.active}
                            </td>
                            <td className="px-2 py-2 text-right tabular-nums text-text-secondary">
                              {q.counts.delayed}
                            </td>
                            <td className="px-2 py-2 text-right tabular-nums text-text-secondary">
                              {q.counts.completed}
                            </td>
                            <td className={cn('px-2 py-2 text-right tabular-nums', q.counts.failed > 0 ? 'text-red-400 font-semibold' : 'text-text-secondary')}>
                              {q.counts.failed}
                            </td>
                          </>
                        ) : (
                          <td className="px-2 py-2 text-right text-red-400" colSpan={5}>
                            {q.error ?? 'unavailable'}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Logs */}
      <div className="rounded-xl border border-border-default bg-bg-surface overflow-hidden">
        <button
          onClick={() => setLogsOpen((o) => !o)}
          className="w-full flex items-center justify-between px-5 py-3.5 bg-bg-elevated hover:bg-bg-surface/80 transition-colors"
        >
          <div className="flex items-center gap-2">
            {logsOpen ? (
              <ChevronDown className="w-4 h-4 text-text-secondary" />
            ) : (
              <ChevronRight className="w-4 h-4 text-text-secondary" />
            )}
            <Terminal className="w-4 h-4 text-accent-blue" />
            <h2 className="text-sm font-bold text-text-primary uppercase tracking-wider">
              API Logs
            </h2>
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-bg-base text-text-secondary border border-border-default font-mono">
              last {filteredLogs.length} of {logs.data?.total_buffered ?? 0} buffered
            </span>
          </div>
          <div className="flex items-center gap-1">
            {(['all', 'error', 'warn', 'info'] as const).map((f) => (
              <button
                key={f}
                onClick={(e) => {
                  e.stopPropagation();
                  setLogFilter(f);
                }}
                className={cn(
                  'px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider transition-colors',
                  logFilter === f
                    ? 'bg-accent-blue text-white'
                    : 'bg-bg-base text-text-secondary hover:text-text-primary border border-border-default',
                )}
              >
                {f}
              </button>
            ))}
          </div>
        </button>
        {logsOpen && (
          <div className="bg-bg-base font-mono text-[11px] max-h-[480px] overflow-y-auto">
            {logs.isLoading ? (
              <div className="p-6 flex items-center justify-center text-text-secondary gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading logs…</span>
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="p-6 text-center text-text-secondary text-xs">
                No log lines match the current filter.
              </div>
            ) : (
              filteredLogs.map((line, idx) => (
                <LogLine key={`${line.timestamp}-${idx}`} line={line} />
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Subcomponents ──────────────────────────────────────────────────────────
function EnvRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-text-secondary">{label}</span>
      <span className="font-mono text-text-primary font-semibold">{value}</span>
    </div>
  );
}

function DataSourceRow({
  icon,
  name,
  configured,
  note,
}: {
  icon: React.ReactNode;
  name: string;
  configured: boolean;
  note?: string;
}) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2 text-text-primary">
        <span className="text-text-secondary">{icon}</span>
        <span className="font-mono">{name}</span>
      </div>
      <div className="flex items-center gap-2">
        {note && <span className="text-[10px] text-text-secondary italic">{note}</span>}
        {configured ? (
          <span className="inline-flex items-center gap-1 text-accent-green font-semibold">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>configured</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-accent-orange font-semibold">
            <XCircle className="w-3.5 h-3.5" />
            <span>missing</span>
          </span>
        )}
      </div>
    </div>
  );
}

const LEVEL_COLORS: Record<LogLineClient['level'], string> = {
  trace: 'text-text-secondary',
  debug: 'text-text-secondary',
  info: 'text-text-primary',
  warn: 'text-accent-orange',
  error: 'text-red-400',
  fatal: 'text-red-500 font-bold',
};

const LEVEL_BG: Record<LogLineClient['level'], string> = {
  trace: 'bg-text-secondary/10',
  debug: 'bg-text-secondary/10',
  info: 'bg-accent-blue/10',
  warn: 'bg-accent-orange/10',
  error: 'bg-red-500/10',
  fatal: 'bg-red-500/20',
};

function LogLine({ line }: { line: LogLineClient }) {
  const time = line.timestamp ? new Date(line.timestamp) : new Date();
  const timeStr = time.toLocaleTimeString('en-US', { hour12: false }) +
    `.${String(time.getMilliseconds()).padStart(3, '0')}`;
  return (
    <div className={cn('flex items-start gap-3 px-4 py-1.5 border-b border-border-default/30 hover:bg-bg-elevated/40 transition-colors', LEVEL_COLORS[line.level])}>
      <span className="text-text-secondary flex-shrink-0 tabular-nums w-[88px]">{timeStr}</span>
      <span
        className={cn(
          'flex-shrink-0 w-12 text-center rounded text-[10px] font-bold uppercase tracking-wider',
          LEVEL_BG[line.level],
        )}
      >
        {line.level}
      </span>
      <span className="flex-1 break-words whitespace-pre-wrap">{line.message}</span>
    </div>
  );
}
