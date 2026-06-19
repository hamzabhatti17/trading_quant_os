'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  createChart,
  createSeriesMarkers,
  ColorType,
  CandlestickSeries,
  HistogramSeries,
  IChartApi,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  UTCTimestamp,
  IPriceLine,
} from 'lightweight-charts';
import { BacktestTrade } from './backtest.types';
import { config } from '@/lib/config';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Loader2, BarChart3, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

interface BacktestChartTabProps {
  trades: BacktestTrade[];
  pair: string;
  timeframe: string;
  selectedTrade: BacktestTrade | null;
}

interface OhlcvResponse {
  symbol: string;
  timeframe: string;
  candles: { time: string; open: number; high: number; low: number; close: number; volume: number }[];
  count: number;
}

function toEpoch(value: string | Date | null | undefined): number | null {
  if (!value) return null;
  const d = new Date(value);
  const t = d.getTime();
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
}

const baseUrl = () => config.QUANT_ENGINE_URL.replace(/\/$/, '');

export function BacktestChartTab({
  trades,
  pair,
  timeframe,
  selectedTrade,
}: BacktestChartTabProps) {
  const [ohlcv, setOhlcv] = useState<OhlcvResponse['candles']>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tradeIndex, setTradeIndex] = useState(0);

  const containerRef = React.useRef<HTMLDivElement>(null);
  const chartRef = React.useRef<IChartApi | null>(null);
  const candleSeriesRef = React.useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = React.useRef<ISeriesApi<'Histogram'> | null>(null);
  // `Time` is the generic type of the chart — we coerce via `any` for the
  // markers plugin ref because the lightweight-charts typings require the
  // same `Time` type used when the chart was created.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const markersRef = React.useRef<ISeriesMarkersPluginApi<any> | null>(null);
  const priceLinesRef = React.useRef<IPriceLine[]>([]);

  // Reset trade index when pair/timeframe changes
  useEffect(() => {
    setTradeIndex(0);
  }, [pair, timeframe]);

  // Fetch OHLCV data
  useEffect(() => {
    if (!pair) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    const url = `${baseUrl()}/market-data/ohlcv/${encodeURIComponent(pair)}?timeframe=${encodeURIComponent(timeframe)}&limit=500`;
    fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: OhlcvResponse) => {
        if (cancelled) return;
        setOhlcv(data.candles || []);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : 'Failed to load chart data');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pair, timeframe]);

  // Build the chart once
  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: '#0D1117' },
        textColor: '#8B949E',
        fontSize: 11,
        fontFamily: 'Inter, sans-serif',
      },
      grid: {
        vertLines: { color: 'rgba(48, 54, 61, 0.3)' },
        horzLines: { color: 'rgba(48, 54, 61, 0.3)' },
      },
      rightPriceScale: { borderColor: '#30363D' },
      timeScale: {
        borderColor: '#30363D',
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: {
        vertLine: { color: '#30363D', width: 1, style: 1 },
        horzLine: { color: '#30363D', width: 1, style: 1 },
      },
      width: containerRef.current.clientWidth,
      height: 420,
    });
    chartRef.current = chart;

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#3FB950',
      downColor: '#F78166',
      borderUpColor: '#3FB950',
      borderDownColor: '#F78166',
      wickUpColor: '#3FB950',
      wickDownColor: '#F78166',
    });
    candleSeriesRef.current = candleSeries;

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
      color: 'rgba(63, 185, 80, 0.3)',
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.85, bottom: 0 },
    });
    volumeSeriesRef.current = volumeSeries;

    // Attach the markers plugin to the candle series
    markersRef.current = createSeriesMarkers(candleSeries, []);

    const handleResize = () => {
      if (containerRef.current && chartRef.current) {
        chartRef.current.applyOptions({
          width: containerRef.current.clientWidth,
        });
      }
    };
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
    };
  }, []);

  // Update candle data
  useEffect(() => {
    if (!candleSeriesRef.current || !volumeSeriesRef.current) return;
    const candles = ohlcv
      .map((c) => ({ t: toEpoch(c.time) }))
      .filter((x): x is { t: number } => x.t !== null);

    if (candles.length === 0) {
      candleSeriesRef.current.setData([]);
      volumeSeriesRef.current.setData([]);
      return;
    }

    const candleData = ohlcv
      .map((c) => {
        const t = toEpoch(c.time);
        return t == null
          ? null
          : {
              time: t as UTCTimestamp,
              open: c.open,
              high: c.high,
              low: c.low,
              close: c.close,
            };
      })
      .filter((x): x is { time: UTCTimestamp; open: number; high: number; low: number; close: number } => x !== null);

    const volumeData = ohlcv
      .map((c) => {
        const t = toEpoch(c.time);
        return t == null
          ? null
          : {
              time: t as UTCTimestamp,
              value: c.volume,
              color: c.close >= c.open ? 'rgba(63, 185, 80, 0.4)' : 'rgba(247, 129, 102, 0.4)',
            };
      })
      .filter((x): x is { time: UTCTimestamp; value: number; color: string } => x !== null);

    candleSeriesRef.current.setData(candleData);
    volumeSeriesRef.current.setData(volumeData);
    chartRef.current?.timeScale().fitContent();
  }, [ohlcv]);

  // Draw trade markers (entry/SL/TP price lines for the currently selected trade)
  useEffect(() => {
    if (!candleSeriesRef.current) return;
    // Clear previous lines
    for (const line of priceLinesRef.current) {
      candleSeriesRef.current.removePriceLine(line);
    }
    priceLinesRef.current = [];

    if (!selectedTrade) return;

    const isLong = selectedTrade.direction === 'long';

    const entryLine = candleSeriesRef.current.createPriceLine({
      price: selectedTrade.entry_price,
      color: isLong ? '#3FB950' : '#F78166',
      lineWidth: 2,
      lineStyle: 0,
      axisLabelVisible: true,
      title: `${isLong ? 'LONG' : 'SHORT'} ENTRY`,
    });

    const slLine = candleSeriesRef.current.createPriceLine({
      price: selectedTrade.sl_price,
      color: '#F78166',
      lineWidth: 1,
      lineStyle: 2,
      axisLabelVisible: true,
      title: 'SL',
    });

    const tpLine = candleSeriesRef.current.createPriceLine({
      price: selectedTrade.tp_price,
      color: '#3FB950',
      lineWidth: 1,
      lineStyle: 2,
      axisLabelVisible: true,
      title: 'TP',
    });

    priceLinesRef.current = [entryLine, slLine, tpLine];

    // Pan to the trade's entry time
    const entryT = toEpoch(selectedTrade.entry_time);
    if (entryT && chartRef.current) {
      const visible = ohlcv.length > 0 ? 50 : 10;
      chartRef.current.timeScale().setVisibleRange({
        from: (entryT - visible * 60) as UTCTimestamp,
        to: (entryT + visible * 60) as UTCTimestamp,
      });
    }
  }, [selectedTrade, ohlcv]);

  // All trade markers as markers on the candle series (entry + exit)
  const allTradeMarkers = useMemo(() => {
    return trades.flatMap((t, idx) => {
      const entryT = toEpoch(t.entry_time);
      if (entryT == null) return [];
      const exitT = toEpoch(t.exit_time);
      const markers: { time: UTCTimestamp; position: 'belowBar' | 'aboveBar'; color: string; shape: 'arrowUp' | 'arrowDown'; text: string }[] = [];
      markers.push({
        time: entryT as UTCTimestamp,
        position: t.direction === 'long' ? 'belowBar' : 'aboveBar',
        color: t.direction === 'long' ? '#3FB950' : '#F78166',
        shape: t.direction === 'long' ? 'arrowUp' : 'arrowDown',
        text: `${idx + 1}`,
      });
      if (exitT != null) {
        const isWin = t.outcome === 'win';
        const isLoss = t.outcome === 'loss';
        markers.push({
          time: exitT as UTCTimestamp,
          position: t.direction === 'long' ? 'aboveBar' : 'belowBar',
          color: isWin ? '#3FB950' : isLoss ? '#F78166' : '#8B949E',
          shape: t.direction === 'long' ? 'arrowDown' : 'arrowUp',
          text: t.outcome.charAt(0).toUpperCase(),
        });
      }
      return markers;
    });
  }, [trades]);

  // Apply markers via a separate useEffect using a setMarkers call
  useEffect(() => {
    if (!markersRef.current) return;
    try {
      markersRef.current.setMarkers(allTradeMarkers);
    } catch {
      // setMarkers requires markers sorted by time — sort defensively
      const sorted = [...allTradeMarkers].sort((a, b) => (a.time as number) - (b.time as number));
      markersRef.current.setMarkers(sorted);
    }
  }, [allTradeMarkers]);

  const handlePrev = () => {
    if (trades.length === 0) return;
    setTradeIndex((i) => (i - 1 + trades.length) % trades.length);
  };
  const handleNext = () => {
    if (trades.length === 0) return;
    setTradeIndex((i) => (i + 1) % trades.length);
  };

  return (
    <div className="space-y-3 animate-in fade-in duration-200">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-border-default bg-bg-surface">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-accent-blue" />
          <span className="text-sm font-bold text-text-primary">
            Trade Replay · {pair} · {timeframe}
          </span>
          <Badge variant="outline" className="border-border-default bg-bg-elevated text-text-secondary text-[10px] font-mono">
            {trades.length} trades
          </Badge>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="icon"
            onClick={handlePrev}
            disabled={trades.length === 0}
            className="h-8 w-8 border-border-default bg-bg-elevated"
          >
            <ChevronLeft className="w-4 h-4" />
          </Button>
          <span className="text-xs text-text-secondary font-mono">
            {trades.length === 0 ? '0/0' : `${tradeIndex + 1} / ${trades.length}`}
          </span>
          <Button
            variant="outline"
            size="icon"
            onClick={handleNext}
            disabled={trades.length === 0}
            className="h-8 w-8 border-border-default bg-bg-elevated"
          >
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <div className="rounded-xl border border-border-default bg-bg-base overflow-hidden relative">
        {loading && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-bg-base/80">
            <div className="flex items-center gap-2 text-text-secondary text-sm">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading chart data…
            </div>
          </div>
        )}
        {error && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-bg-base/80">
            <div className="text-center space-y-2">
              <p className="text-sm text-accent-orange">Failed to load chart</p>
              <p className="text-[10px] text-text-secondary">{error}</p>
            </div>
          </div>
        )}
        <div ref={containerRef} style={{ height: 420 }} />
      </div>

      {selectedTrade ? (
        <div className="p-4 rounded-xl border border-accent-blue/30 bg-accent-blue/5 grid grid-cols-2 md:grid-cols-6 gap-3 text-xs">
          <div>
            <div className="text-[10px] text-text-secondary uppercase font-bold">Pair</div>
            <div className="text-sm font-mono font-bold text-text-primary">{selectedTrade.pair}</div>
          </div>
          <div>
            <div className="text-[10px] text-text-secondary uppercase font-bold">Direction</div>
            <div
              className={cn(
                'text-sm font-bold uppercase',
                selectedTrade.direction === 'long' ? 'text-accent-green' : 'text-accent-orange'
              )}
            >
              {selectedTrade.direction}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-text-secondary uppercase font-bold">Entry</div>
            <div className="text-sm font-mono text-text-primary">{selectedTrade.entry_price}</div>
          </div>
          <div>
            <div className="text-[10px] text-text-secondary uppercase font-bold">SL / TP</div>
            <div className="text-sm font-mono text-text-primary">
              {selectedTrade.sl_price} / {selectedTrade.tp_price}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-text-secondary uppercase font-bold">Planned / Actual</div>
            <div className="text-sm font-mono text-text-primary">
              {selectedTrade.planned_rr.toFixed(2)}R /{' '}
              <span
                className={
                  (selectedTrade.actual_rr ?? 0) >= 0 ? 'text-accent-green' : 'text-accent-orange'
                }
              >
                {selectedTrade.actual_rr != null ? `${selectedTrade.actual_rr.toFixed(2)}R` : '—'}
              </span>
            </div>
          </div>
          <div>
            <div className="text-[10px] text-text-secondary uppercase font-bold">Outcome</div>
            <div
              className={cn(
                'text-sm font-bold uppercase',
                selectedTrade.outcome === 'win' ? 'text-accent-green' : 'text-accent-orange'
              )}
            >
              {selectedTrade.outcome}
            </div>
          </div>
        </div>
      ) : (
        <div className="p-3 rounded-xl border border-border-default bg-bg-surface text-center text-xs text-text-secondary">
          Click any trade in the Trades tab to highlight its entry / SL / TP on the chart.
        </div>
      )}
    </div>
  );
}
