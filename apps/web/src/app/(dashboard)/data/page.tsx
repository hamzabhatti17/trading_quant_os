'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, post } from '@/lib/api';
import {
  Database,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ChevronDown,
  ChevronRight,
  Loader2,
  Activity,
  Clock,
  HardDrive,
  TrendingUp,
  X,
  Bitcoin,
  Coins,
  Banknote,
  Gem,
  Play,
} from 'lucide-react';
import { useDataCoverage, type DataCoverageResponse, type PairCoverage } from '@/hooks/use-data-coverage';
import { useSyncStatus } from '@/hooks/use-sync-status';

// ── Pair groupings matching config/pairs.py ─────────────────────────────────
const CRYPTO_PAIRS = ['BTCUSDT','PAXGUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','AVAXUSDT','LINKUSDT','DOTUSDT'];
const FOREX_PAIRS  = ['EURUSD','GBPUSD','USDJPY','AUDUSD','USDCAD','USDCHF','NZDUSD','EURGBP','EURJPY','GBPJPY'];
const GOLD_PAIRS   = ['XAUUSD'];
const STOCK_PAIRS  = ['SPY','QQQ','DIA','AAPL','MSFT','GOOGL','AMZN','NVDA','TSLA','META'];

const ALL_TFS = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'];
// Forex, gold and stocks are only synced on these, and their markets close.
const CORE_TFS = ['1h', '4h', '1d'];
const MAX_CLOSED_DAYS = 5; // a long weekend plus the daily sync

type RowStatus = 'green' | 'orange' | 'red' | 'pending';

function getPairStatus(coverage: PairCoverage | undefined, live: boolean): RowStatus {
  const rows = (live ? ALL_TFS : CORE_TFS).map((tf) => coverage?.[tf]);
  if (rows.some((r) => r?.pending)) return 'pending';
  if (rows.every((r) => !r || r.count === 0)) return 'red';
  const allGood = rows.every((r) => {
    if (!r?.latest) return false;
    if (live) return r.stale === false;
    return r.count >= 100 && Date.now() - new Date(r.latest).getTime() < MAX_CLOSED_DAYS * 86_400_000;
  });
  return allGood ? 'green' : 'orange';
}

/** Open time of the newest candle on any timeframe. */
function newestCandle(coverage: PairCoverage | undefined): string | null {
  const times = ALL_TFS.map((tf) => coverage?.[tf]?.latest).filter((t): t is string => !!t);
  return times.length ? times.reduce((a, b) => (a > b ? a : b)) : null;
}

/** Missing candles on all timeframes together; null where gaps are normal. */
function totalMissing(coverage: PairCoverage | undefined): number | null {
  const gaps = ALL_TFS.map((tf) => coverage?.[tf]?.missing).filter((m): m is number => m != null);
  return gaps.length ? gaps.reduce((a, b) => a + b, 0) : null;
}

function StatusIcon({ status }: { status: RowStatus }) {
  if (status === 'pending') return <Loader2 className="w-4 h-4 animate-spin text-text-secondary" />;
  if (status === 'green') return <CheckCircle2 className="w-4 h-4 text-accent-green" />;
  if (status === 'orange') return <AlertTriangle className="w-4 h-4 text-accent-orange" />;
  return <XCircle className="w-4 h-4 text-red-400" />;
}

function formatCount(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toString();
}

function formatBytes(bytes: number): string {
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(2)} GB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

function formatTimeAgo(isoStr: string): string {
  const diff = Date.now() - new Date(isoStr).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function formatDate(isoStr: string | null): string {
  if (!isoStr) return '—';
  return new Date(isoStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' });
}

// ── Section Table ─────────────────────────────────────────────────────────────
interface SectionProps {
  title: string;
  pairs: string[];
  coverage: DataCoverageResponse['coverage'] | undefined;
  onRowClick: (pair: string) => void;
  /** Fed by the real-time stream, so every timeframe has to be up to date. */
  live?: boolean;
}

function SectionTable({ title, pairs, coverage, onRowClick, live = false }: SectionProps) {
  const [open, setOpen] = useState(live);

  return (
    <div className="rounded-xl border border-border-default bg-bg-surface overflow-hidden mb-4">
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between px-5 py-3.5 bg-bg-elevated hover:bg-bg-surface/80 transition-colors"
      >
        <div className="flex items-center gap-2.5">
          {open ? <ChevronDown className="w-4 h-4 text-text-secondary" /> : <ChevronRight className="w-4 h-4 text-text-secondary" />}
          <span className="font-semibold text-sm text-text-primary tracking-wide">{title}</span>
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-bg-base text-text-secondary border border-border-default">
            {pairs.length} pairs
          </span>
        </div>
      </button>

      {open && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border-default text-text-secondary">
                <th className="px-5 py-2.5 text-left font-semibold w-28">Pair</th>
                {ALL_TFS.map((tf) => (
                  <th key={tf} className="px-3 py-2.5 text-right font-semibold">{tf}</th>
                ))}
                <th
                  className="px-4 py-2.5 text-right font-semibold"
                  title="Candles absent between the first and last stored one, all timeframes together. Can include hours when Binance itself was down."
                >
                  Missing
                </th>
                <th className="px-4 py-2.5 text-left font-semibold">First candle</th>
                <th className="px-4 py-2.5 text-left font-semibold">Newest candle</th>
                <th className="px-4 py-2.5 text-center font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {pairs.map((pair) => {
                const pairCov = coverage?.[pair];
                const status = getPairStatus(pairCov, live);
                const newest = newestCandle(pairCov);
                const missing = totalMissing(pairCov);

                return (
                  <tr
                    key={pair}
                    onClick={() => onRowClick(pair)}
                    className="border-b border-border-default/50 hover:bg-bg-elevated/60 cursor-pointer transition-colors group"
                  >
                    <td className="px-5 py-2.5 font-mono font-semibold text-text-primary group-hover:text-accent-blue transition-colors">
                      {pair}
                    </td>
                    {ALL_TFS.map((tf) => {
                      const cell = pairCov?.[tf];
                      return (
                        <td
                          key={tf}
                          className={`px-3 py-2.5 text-right tabular-nums ${cell?.stale ? 'text-accent-orange font-semibold' : 'text-text-secondary'}`}
                          title={cell?.latest ? `Newest ${new Date(cell.latest).toLocaleString()}` : undefined}
                        >
                          {cell?.pending ? '…' : cell?.count ? formatCount(cell.count) : '—'}
                        </td>
                      );
                    })}
                    <td className={`px-4 py-2.5 text-right tabular-nums ${missing ? 'text-accent-orange' : 'text-text-secondary'}`}>
                      {missing ?? '—'}
                    </td>
                    <td className="px-4 py-2.5 text-text-secondary">{formatDate(pairCov?.['1h']?.earliest ?? null)}</td>
                    <td className="px-4 py-2.5 text-text-secondary">{newest ? formatTimeAgo(newest) : '—'}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex justify-center">
                        <StatusIcon status={status} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── Confirm Modal ─────────────────────────────────────────────────────────────
function ConfirmSyncModal({
  title,
  description,
  warning,
  confirmLabel = 'Start Sync',
  onConfirm,
  onCancel,
  loading,
}: {
  title: string;
  description: React.ReactNode;
  warning?: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  loading: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="bg-bg-surface border border-border-default rounded-2xl shadow-2xl p-8 max-w-md w-full mx-4 animate-in fade-in zoom-in-95 duration-200">
        <div className="flex items-start justify-between mb-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-accent-orange/15 flex items-center justify-center">
              <Database className="w-5 h-5 text-accent-orange" />
            </div>
            <h2 className="text-base font-bold text-text-primary">{title}</h2>
          </div>
          <button onClick={onCancel} className="text-text-secondary hover:text-text-primary transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="text-sm text-text-secondary leading-relaxed mb-6">
          {description}
          {warning && (
            <>
              <br /><br />
              <span className="text-accent-orange font-medium">⚠ {warning}</span>
            </>
          )}
        </div>

        <div className="flex gap-3">
          <button
            onClick={onCancel}
            className="flex-1 px-4 py-2.5 rounded-lg border border-border-default text-text-secondary hover:text-text-primary hover:bg-bg-elevated transition-colors text-sm font-medium"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={loading}
            className="flex-1 px-4 py-2.5 rounded-lg bg-accent-orange text-white hover:bg-accent-orange/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-sm font-semibold flex items-center justify-center gap-2"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            {loading ? 'Starting…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Pending sync config (stored at module level to keep modal cancel-safe) ──
interface PendingSync {
  title: string;
  description: React.ReactNode;
  warning?: string;
  body: {
    asset_classes?: string[];
    pairs?: string[];
    timeframes?: string[];
  };
}

const SYNC_ALL_BODY = {
  asset_classes: ['crypto'],
  pairs: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
  timeframes: ['1h', '4h', '1d'],
};

const SYNC_BTC_ALL_TF_BODY = {
  asset_classes: ['crypto'],
  pairs: ['BTCUSDT'],
  timeframes: ALL_TFS,
};

const SYNC_TOP_CRYPTO_BODY = {
  asset_classes: ['crypto'],
  pairs: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'],
  timeframes: ['1h', '4h', '1d'],
};

const SYNC_FOREX_BODY = {
  asset_classes: ['forex'],
  timeframes: ['1h', '4h', '1d'],
};

const SYNC_GOLD_BODY = {
  asset_classes: ['gold'],
  timeframes: ['1h', '4h', '1d'],
};

// ── Page ─────────────────────────────────────────────────────────────────────
export default function DataCoveragePage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: coverageData, isLoading: coverageLoading, error: coverageError } = useDataCoverage();
  const { data: syncStatus } = useSyncStatus();

  const [pendingSync, setPendingSync] = useState<PendingSync | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const coverage = coverageData?.coverage;

  // ── Summary cards ──────────────────────────────────────────────────────────
  const { totalCandles, cryptoLive, cryptoMissing, counting } = useMemo(() => {
    const cells = Object.values(coverage ?? {}).flatMap((pairCov) => Object.values(pairCov ?? {}));
    return {
      totalCandles: cells.reduce((sum, c) => sum + (c?.count ?? 0), 0),
      cryptoLive: CRYPTO_PAIRS.filter((p) => getPairStatus(coverage?.[p], true) === 'green').length,
      cryptoMissing: CRYPTO_PAIRS.reduce((sum, p) => sum + (totalMissing(coverage?.[p]) ?? 0), 0),
      counting: cells.some((c) => c?.pending),
    };
  }, [coverage]);

  // ── Sync status UI ─────────────────────────────────────────────────────────
  const syncIndicator = useMemo(() => {
    if (!syncStatus) return { dot: 'bg-gray-500', text: 'Unknown', animated: false };
    if (syncStatus.running) {
      return { dot: 'bg-accent-orange pulse-warning-dot', text: 'Sync in progress…', animated: true };
    }
    if (syncStatus.last_result) {
      const ago = formatTimeAgo(syncStatus.last_result.started_at);
      return { dot: 'bg-accent-green pulse-success-dot', text: `Last sync: ${ago}`, animated: false };
    }
    if (syncStatus.error) {
      return { dot: 'bg-red-400', text: `Error: ${syncStatus.error.slice(0, 50)}`, animated: false };
    }
    return { dot: 'bg-red-400', text: 'No sync yet', animated: false };
  }, [syncStatus]);

  // ── Trigger sync flow ──────────────────────────────────────────────────────
  const openSyncConfirm = (cfg: PendingSync) => {
    setSubmitError(null);
    setPendingSync(cfg);
  };

  const handleConfirmSync = async () => {
    if (!pendingSync) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await post<unknown>('/market-data/sync', pendingSync.body);
      queryClient.invalidateQueries({ queryKey: ['sync-status'] });
      queryClient.invalidateQueries({ queryKey: ['data-coverage'] });
      setPendingSync(null);
    } catch (e: unknown) {
      const message = e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Unknown error';
      setSubmitError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRowClick = (pair: string) => {
    router.push(`/signals?pair=${pair}`);
  };

  const isRunning = syncStatus?.running === true;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text-primary tracking-tight flex items-center gap-3">
            <Database className="w-6 h-6 text-accent-blue" />
            Data Coverage
          </h1>
          <p className="text-sm text-text-secondary mt-1">
            Candles stored per pair and timeframe. Crypto is saved live as each candle closes, and gaps
            are refilled automatically.
          </p>
        </div>

        {/* Sync Status + Sync All Data Button */}
        <div className="flex items-center gap-4 flex-wrap">
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-bg-surface border border-border-default">
            <span className={`w-2 h-2 rounded-full inline-block ${syncIndicator.dot}`} />
            <span className="text-xs text-text-secondary">{syncIndicator.text}</span>
          </div>

          <button
            id="trigger-sync-all-btn"
            onClick={() =>
              openSyncConfirm({
                title: 'Sync All Data',
                description: (
                  <span>
                    Will download OHLCV data for{' '}
                    <span className="text-text-primary font-semibold">
                      {SYNC_ALL_BODY.pairs.length} pairs × {SYNC_ALL_BODY.timeframes.length} timeframes
                    </span>{' '}
                    on the crypto asset class.
                  </span>
                ),
                warning: 'First run may take 30–60 minutes. The sync runs in the background.',
                body: SYNC_ALL_BODY,
              })
            }
            disabled={isRunning}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-accent-blue text-white text-sm font-semibold hover:bg-accent-blue/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors shadow-sm"
          >
            {isRunning ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            Sync All Data
          </button>
        </div>
      </div>

      {/* Quick Sync Options */}
      <div className="rounded-xl border border-border-default bg-bg-surface p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Play className="w-4 h-4 text-accent-blue" />
            <h2 className="text-sm font-bold text-text-primary uppercase tracking-wider">
              Quick Sync
            </h2>
            <span className="text-[10px] font-mono text-text-secondary">
              Runs in background · Polled every 3s
            </span>
          </div>
          {syncStatus?.running && (
            <div className="flex items-center gap-1.5 text-xs text-accent-orange">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span className="font-bold">Sync in progress…</span>
            </div>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <QuickSyncButton
            icon={<Bitcoin className="w-4 h-4 text-accent-orange" />}
            title="Sync BTC"
            subtitle={`All timeframes · ${ALL_TFS.length} TFs`}
            onClick={() =>
              openSyncConfirm({
                title: 'Sync BTC (All Timeframes)',
                description: (
                  <span>
                    Pulls <span className="text-text-primary font-semibold">BTCUSDT</span> across{' '}
                    <span className="text-text-primary font-semibold">7 timeframes</span> (1m → 1w).
                  </span>
                ),
                warning: '7 timeframes × up to 5000 candles each. Larger dataset than the default sync.',
                body: SYNC_BTC_ALL_TF_BODY,
              })
            }
            disabled={isRunning}
          />
          <QuickSyncButton
            icon={<Coins className="w-4 h-4 text-accent-blue" />}
            title="Sync Top Crypto"
            subtitle="BTC · ETH · SOL · BNB · XRP"
            onClick={() =>
              openSyncConfirm({
                title: 'Sync Top Crypto',
                description: (
                  <span>
                    Pulls <span className="text-text-primary font-semibold">5 top pairs</span> ×{' '}
                    <span className="text-text-primary font-semibold">3 core timeframes</span>.
                  </span>
                ),
                body: SYNC_TOP_CRYPTO_BODY,
              })
            }
            disabled={isRunning}
          />
          <QuickSyncButton
            icon={<Banknote className="w-4 h-4 text-accent-green" />}
            title="Sync Forex"
            subtitle="OANDA · 10 pairs"
            onClick={() =>
              openSyncConfirm({
                title: 'Sync Forex',
                description: (
                  <span>
                    Pulls <span className="text-text-primary font-semibold">{FOREX_PAIRS.length} forex pairs</span> ×{' '}
                    <span className="text-text-primary font-semibold">3 core timeframes</span> from OANDA.
                  </span>
                ),
                warning: 'Requires a valid OANDA_API_KEY. Pair coverage depends on your account tier.',
                body: SYNC_FOREX_BODY,
              })
            }
            disabled={isRunning}
          />
          <QuickSyncButton
            icon={<Gem className="w-4 h-4 text-accent-yellow" />}
            title="Sync Gold"
            subtitle="XAUUSD"
            onClick={() =>
              openSyncConfirm({
                title: 'Sync Gold',
                description: (
                  <span>
                    Pulls <span className="text-text-primary font-semibold">XAUUSD</span> ×{' '}
                    <span className="text-text-primary font-semibold">3 core timeframes</span>.
                  </span>
                ),
                body: SYNC_GOLD_BODY,
              })
            }
            disabled={isRunning}
          />
        </div>
      </div>

      {submitError && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-sm">
          <XCircle className="w-4 h-4 flex-shrink-0" />
          <span>Failed to trigger sync: {submitError}</span>
        </div>
      )}

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <SummaryCard
          icon={<Activity className="w-4 h-4 text-accent-blue" />}
          label="Total Candles"
          value={coverageLoading ? '…' : formatCount(totalCandles)}
          sub={counting ? 'still counting…' : 'all pairs, 7 timeframes'}
        />
        <SummaryCard
          icon={<CheckCircle2 className="w-4 h-4 text-accent-green" />}
          label="Crypto Up To Date"
          value={coverageLoading ? '…' : `${cryptoLive}/${CRYPTO_PAIRS.length}`}
          sub="pairs current on every timeframe"
          accent={cryptoLive === CRYPTO_PAIRS.length ? 'green' : 'orange'}
        />
        <SummaryCard
          icon={<AlertTriangle className="w-4 h-4 text-accent-orange" />}
          label="Missing Crypto Candles"
          value={coverageLoading ? '…' : formatCount(cryptoMissing)}
          sub="between first and newest candle"
          accent={cryptoMissing > 0 ? 'orange' : undefined}
        />
        <SummaryCard
          icon={<HardDrive className="w-4 h-4 text-text-secondary" />}
          label="Database Size"
          value={coverageData?.database_bytes ? formatBytes(coverageData.database_bytes) : '—'}
          sub="on disk, everything included"
        />
      </div>

      {/* Coverage grid */}
      {coverageLoading ? (
        <div className="flex items-center justify-center h-48 text-text-secondary gap-3">
          <Loader2 className="w-5 h-5 animate-spin" />
          <span className="text-sm">Loading coverage data…</span>
        </div>
      ) : coverageError ? (
        <div className="flex flex-col items-center justify-center h-48 gap-3 text-text-secondary">
          <XCircle className="w-8 h-8 text-red-400" />
          <p className="text-sm text-red-400">Failed to load coverage: {coverageError.message}</p>
          <p className="text-xs">The market-data proxy could not reach the quant engine. Check API logs.</p>
        </div>
      ) : (
        <>
          <SectionTable title="🔵  Crypto" pairs={CRYPTO_PAIRS} coverage={coverage} onRowClick={handleRowClick} live />
          <SectionTable title="💱  Forex"  pairs={FOREX_PAIRS}  coverage={coverage} onRowClick={handleRowClick} />
          <SectionTable title="🥇  Gold"   pairs={GOLD_PAIRS}   coverage={coverage} onRowClick={handleRowClick} />
          <SectionTable title="📈  Stocks" pairs={STOCK_PAIRS}  coverage={coverage} onRowClick={handleRowClick} />
        </>
      )}

      {/* Active sync progress banner */}
      {syncStatus?.running && (
        <div className="rounded-xl border border-accent-orange/30 bg-accent-orange/5 p-4 flex items-center gap-3">
          <Loader2 className="w-5 h-5 text-accent-orange animate-spin flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-text-primary">
              Sync in progress
            </p>
            <p className="text-xs text-text-secondary">
              {syncStatus.started
                ? `Started ${formatTimeAgo(syncStatus.started)} · status updates every 3s`
                : 'Status updates every 3 seconds'}
            </p>
          </div>
          <span className="text-[10px] font-mono text-accent-orange">POLLING 3s</span>
        </div>
      )}

      {/* Last sync result details */}
      {syncStatus?.last_result && (
        <div className="rounded-xl border border-border-default bg-bg-surface p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
            <TrendingUp className="w-4 h-4 text-accent-blue" />
            Last Sync Result
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <Stat label="New Candles" value={formatCount(syncStatus.last_result.total_new_candles)} />
            <Stat label="Total Jobs"  value={syncStatus.last_result.total_jobs.toString()} />
            <Stat label="Duration"    value={`${syncStatus.last_result.duration_seconds.toFixed(0)}s`} />
            <Stat label="Failed"      value={syncStatus.last_result.failed.toString()} accent={syncStatus.last_result.failed > 0 ? 'red' : undefined} />
          </div>
          {syncStatus.last_result.errors.length > 0 && (
            <div className="mt-2 space-y-1">
              {syncStatus.last_result.errors.map((e, i) => (
                <p key={i} className="text-[11px] text-red-400 bg-red-400/5 px-2 py-1 rounded border border-red-400/10">
                  <span className="font-semibold">{e.asset}:</span> {e.error}
                </p>
              ))}
            </div>
          )}
          <div className="flex items-center gap-1.5 text-[11px] text-text-secondary">
            <Clock className="w-3 h-3" />
            Started at {new Date(syncStatus.last_result.started_at).toLocaleString()}
          </div>
        </div>
      )}

      {/* Confirm modal */}
      {pendingSync && (
        <ConfirmSyncModal
          title={pendingSync.title}
          description={pendingSync.description}
          warning={pendingSync.warning}
          onConfirm={handleConfirmSync}
          onCancel={() => setPendingSync(null)}
          loading={submitting}
        />
      )}
    </div>
  );
}

// ── Quick sync button ───────────────────────────────────────────────────────
function QuickSyncButton({
  icon,
  title,
  subtitle,
  onClick,
  disabled,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="group flex items-start gap-3 p-3.5 rounded-lg border border-border-default bg-bg-elevated hover:border-accent-blue/50 hover:bg-bg-surface text-left transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
    >
      <div className="w-9 h-9 rounded-lg bg-bg-base border border-border-default flex items-center justify-center flex-shrink-0 group-hover:border-accent-blue/30">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-text-primary group-hover:text-accent-blue transition-colors">
          {title}
        </p>
        <p className="text-[11px] text-text-secondary mt-0.5 truncate font-mono">
          {subtitle}
        </p>
      </div>
      <Play className="w-3.5 h-3.5 text-text-secondary group-hover:text-accent-blue transition-colors flex-shrink-0 mt-1" />
    </button>
  );
}

// ── Small helpers ──────────────────────────────────────────────────────────
function SummaryCard({
  icon,
  label,
  value,
  sub,
  accent,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub: string;
  accent?: 'green' | 'orange';
}) {
  const accentClass = accent === 'green' ? 'text-accent-green' : accent === 'orange' ? 'text-accent-orange' : 'text-text-primary';
  return (
    <div className="rounded-xl border border-border-default bg-bg-surface p-4 space-y-2">
      <div className="flex items-center gap-2 text-text-secondary text-xs font-medium">
        {icon}
        {label}
      </div>
      <p className={`text-2xl font-bold tabular-nums tracking-tight ${accentClass}`}>{value}</p>
      <p className="text-[11px] text-text-secondary">{sub}</p>
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: 'red' }) {
  return (
    <div>
      <p className="text-text-secondary mb-0.5">{label}</p>
      <p className={`font-semibold tabular-nums ${accent === 'red' ? 'text-red-400' : 'text-text-primary'}`}>{value}</p>
    </div>
  );
}
