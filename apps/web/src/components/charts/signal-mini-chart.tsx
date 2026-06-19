'use client';

import { useMemo } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ArrowUpRight, BarChart3 } from 'lucide-react';

import { Skeleton } from '@/components/ui/skeleton';
import { useChartData } from '@/hooks/use-chart-data';
import type { Signal } from '@quant-os/shared-types';
import type { PriceLine, SignalMarker } from './trading-chart';

const TradingChart = dynamic(
  () => import('./trading-chart').then((m) => m.TradingChart),
  { ssr: false, loading: () => <Skeleton className="w-full bg-bg-surface/50" /> }
);

interface SignalMiniChartProps {
  signal: Signal;
  /** Number of hourly candles to load BEFORE the signal trigger. */
  lookback?: number;
  /** Additional hours to extend AFTER close / trigger to show the outcome. */
  tailHours?: number;
  height?: number;
}

export function SignalMiniChart({
  signal,
  lookback = 100,
  tailHours = 12,
  height = 250,
}: SignalMiniChartProps) {
  const { from, to } = useMemo(() => {
    const triggeredAt = new Date(signal.triggered_at);
    const start = new Date(triggeredAt.getTime() - lookback * 3_600_000);
    const endTs =
      signal.closed_at != null
        ? new Date(signal.closed_at).getTime() + tailHours * 3_600_000
        : triggeredAt.getTime() + tailHours * 3_600_000;
    return {
      from: start.toISOString(),
      to: new Date(endTs).toISOString(),
    };
  }, [signal.triggered_at, signal.closed_at, lookback, tailHours]);

  const { data, isLoading } = useChartData({
    symbol: signal.pair,
    timeframe: '1h',
    from,
    to,
    limit: 200,
  });

  const candles = data?.candles ?? [];
  const isLong = signal.direction === 'long';

  const priceLines: PriceLine[] = useMemo(
    () => [
      {
        price: Number(signal.entry_price),
        color: '#58A6FF',
        lineWidth: 1,
        lineStyle: 2,
        title: 'Entry',
        axisLabelVisible: true,
      },
      {
        price: Number(signal.sl_price),
        color: '#F78166',
        lineWidth: 1,
        lineStyle: 2,
        title: 'SL',
        axisLabelVisible: true,
      },
      {
        price: Number(signal.tp_price),
        color: '#3FB950',
        lineWidth: 1,
        lineStyle: 2,
        title: 'TP',
        axisLabelVisible: true,
      },
    ],
    [signal.entry_price, signal.sl_price, signal.tp_price]
  );

  const markers: SignalMarker[] = useMemo(() => {
    const list: SignalMarker[] = [
      {
        time: signal.triggered_at,
        price: Number(signal.entry_price),
        type: 'entry',
        color: isLong ? '#3FB950' : '#F78166',
        label: `${isLong ? '▲' : '▼'} ENTRY`,
        signalId: signal.id,
      },
    ];

    if (signal.closed_at != null) {
      const exitPrice =
        signal.close_price != null
          ? Number(signal.close_price)
          : signal.outcome === 'win'
          ? Number(signal.tp_price)
          : signal.outcome === 'loss'
          ? Number(signal.sl_price)
          : Number(signal.entry_price);

      const color =
        signal.outcome === 'win'
          ? '#3FB950'
          : signal.outcome === 'loss'
          ? '#F78166'
          : '#8B949E';

      const label =
        signal.outcome === 'win'
          ? '✓ TP'
          : signal.outcome === 'loss'
          ? '✗ SL'
          : '→ Exit';

      list.push({
        time: signal.closed_at,
        price: exitPrice,
        type: 'exit',
        color,
        label,
        signalId: signal.id,
      });
    }

    return list;
  }, [
    signal.id,
    signal.triggered_at,
    signal.closed_at,
    signal.close_price,
    signal.entry_price,
    signal.tp_price,
    signal.sl_price,
    signal.outcome,
    isLong,
  ]);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 text-[10px] font-bold text-text-secondary uppercase tracking-wider">
        <BarChart3 className="w-3.5 h-3.5 text-accent-blue" />
        Chart Preview · {signal.pair} · 1H
      </div>
      <div
        className="rounded-lg overflow-hidden border border-border-default bg-bg-base relative"
        style={{ height }}
      >
        {isLoading ? (
          <Skeleton className="h-full w-full bg-bg-surface/50" />
        ) : candles.length === 0 ? (
          <div className="h-full w-full flex items-center justify-center text-xs text-text-secondary">
            No chart data available for {signal.pair}
          </div>
        ) : (
          <TradingChart
            candles={candles}
            markers={markers}
            priceLines={priceLines}
            height={height}
            showVolume={false}
          />
        )}
      </div>
      <Link
        href={`/charts?symbol=${encodeURIComponent(signal.pair)}&tf=1h`}
        className="flex items-center justify-center gap-1 text-[11px] text-accent-blue hover:underline font-semibold"
      >
        Open full chart <ArrowUpRight className="w-3 h-3" />
      </Link>
    </div>
  );
}

export default SignalMiniChart;
