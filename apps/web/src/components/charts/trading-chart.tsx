'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  LineStyle,
  MouseEventParams,
  SeriesMarker,
  Time,
  UTCTimestamp,
  createChart,
  createSeriesMarkers,
  LineSeries,
} from 'lightweight-charts';
import { ChevronDown, Database, Trash2, LineChart, Brush, Loader2 } from 'lucide-react';
import Link from 'next/link';

import { cn } from '@/lib/utils';

export interface CandleData {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Market buys minus market sells; null or missing where it is not known. */
  delta?: number | null;
}

export interface SignalMarker {
  time: string;
  price: number;
  type: 'entry' | 'exit';
  color: string;
  label: string;
  signalId: string;
  direction?: 'long' | 'short';
}

export interface PriceLine {
  price: number;
  color: string;
  lineWidth: number;
  lineStyle: number;
  title: string;
  axisLabelVisible: boolean;
}

export interface TradingChartProps {
  candles: CandleData[];
  markers?: SignalMarker[];
  priceLines?: PriceLine[];
  height?: number;
  showVolume?: boolean;
  onCandleHover?: (candle: CandleData | null) => void;
  onMarkerClick?: (signalId: string) => void;
  /** Show candles only up to (inclusive) this index — used for replay scrubbing */
  replayIndex?: number;
  className?: string;
  isLoading?: boolean;
  timeframe?: string;
  onTimeframeChange?: (tf: string) => void;
  /** The candle that is still forming — redrawn in place on every tick. */
  liveCandle?: CandleData | null;
  /** Buy/sell volume delta in its own pane under the candles. */
  showDelta?: boolean;
}

type CandleSeries = ISeriesApi<'Candlestick'>;
type VolumeSeries = ISeriesApi<'Histogram'>;
type MarkersPlugin = ISeriesMarkersPluginApi<Time>;

const deltaPoint = (c: CandleData) => ({
  time: toUTC(c.time),
  // A bar without a value leaves a gap instead of claiming a delta of zero.
  ...(c.delta == null
    ? {}
    : { value: c.delta, color: c.delta >= 0 ? 'rgba(63, 185, 80, 0.7)' : 'rgba(247, 129, 102, 0.7)' }),
});

const toUTC = (iso: string): UTCTimestamp =>
  Math.floor(new Date(iso).getTime() / 1000) as UTCTimestamp;

// ─── Technical Indicators Math ──────────────────────────────────────────────

function calculateEMA(data: CandleData[], period: number) {
  if (data.length < period) return [];
  const ema: { time: string; value: number }[] = [];
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += data[i]!.close;
  }
  let val = sum / period;
  ema.push({ time: data[period - 1]!.time, value: val });

  for (let i = period; i < data.length; i++) {
    val = data[i]!.close * k + val * (1 - k);
    ema.push({ time: data[i]!.time, value: val });
  }
  return ema;
}

function calculateSMA(data: CandleData[], period: number) {
  if (data.length < period) return [];
  const sma: { time: string; value: number }[] = [];
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += data[i]!.close;
  }
  sma.push({ time: data[period - 1]!.time, value: sum / period });

  for (let i = period; i < data.length; i++) {
    sum = sum - data[i - period]!.close + data[i]!.close;
    sma.push({ time: data[i]!.time, value: sum / period });
  }
  return sma;
}

function calculateBollingerBands(data: CandleData[], period = 20, multiplier = 2) {
  if (data.length < period) return { upper: [], middle: [], lower: [] };
  const upper: { time: string; value: number }[] = [];
  const middle: { time: string; value: number }[] = [];
  const lower: { time: string; value: number }[] = [];

  for (let i = period - 1; i < data.length; i++) {
    let sum = 0;
    for (let j = 0; j < period; j++) {
      sum += data[i - j]!.close;
    }
    const sma = sum / period;

    let variance = 0;
    for (let j = 0; j < period; j++) {
      variance += Math.pow(data[i - j]!.close - sma, 2);
    }
    const std = Math.sqrt(variance / period);

    const time = data[i]!.time;
    middle.push({ time, value: sma });
    upper.push({ time, value: sma + multiplier * std });
    lower.push({ time, value: sma - multiplier * std });
  }
  return { upper, middle, lower };
}

function calculateRSI(data: CandleData[], period = 14) {
  if (data.length <= period) return [];
  const rsi: { time: string; value: number }[] = [];
  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {
    const diff = data[i]!.close - data[i - 1]!.close;
    if (diff > 0) gains += diff;
    else losses -= diff;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;
  let firstRsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  rsi.push({ time: data[period]!.time, value: firstRsi });

  for (let i = period + 1; i < data.length; i++) {
    const diff = data[i]!.close - data[i - 1]!.close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    const val = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    rsi.push({ time: data[i]!.time, value: val });
  }
  return rsi;
}

function calculateMACD(data: CandleData[], fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
  if (data.length < slowPeriod) return { macdLine: [], signal: [], histogram: [] };

  const emaFast = calculateEMA(data, fastPeriod);
  const emaSlow = calculateEMA(data, slowPeriod);

  const macdLine: { time: string; value: number }[] = [];
  for (const slow of emaSlow) {
    const fast = emaFast.find((f) => f.time === slow.time);
    if (fast) {
      macdLine.push({ time: slow.time, value: fast.value - slow.value });
    }
  }

  if (macdLine.length < signalPeriod) {
    return { macdLine: [], signal: [], histogram: [] };
  }

  const kSignal = 2 / (signalPeriod + 1);
  let sumSignal = 0;
  for (let i = 0; i < signalPeriod; i++) {
    sumSignal += macdLine[i]!.value;
  }
  let valSignal = sumSignal / signalPeriod;
  const signal: { time: string; value: number }[] = [];
  signal.push({ time: macdLine[signalPeriod - 1]!.time, value: valSignal });

  for (let i = signalPeriod; i < macdLine.length; i++) {
    valSignal = macdLine[i]!.value * kSignal + valSignal * (1 - kSignal);
    signal.push({ time: macdLine[i]!.time, value: valSignal });
  }

  const histogram: { time: string; value: number }[] = [];
  for (const sig of signal) {
    const macdVal = macdLine.find((m) => m.time === sig.time)?.value || 0;
    histogram.push({ time: sig.time, value: macdVal - sig.value });
  }

  const validTimes = new Set(signal.map((s) => s.time));
  return {
    macdLine: macdLine.filter((m) => validTimes.has(m.time)),
    signal,
    histogram,
  };
}

function calculateStochastic(data: CandleData[], kPeriod = 14, dPeriod = 3, slowing = 3) {
  if (data.length < kPeriod) return { k: [], d: [] };
  const rawK: { time: string; value: number }[] = [];

  for (let i = kPeriod - 1; i < data.length; i++) {
    let minLow = Infinity;
    let maxHigh = -Infinity;
    for (let j = 0; j < kPeriod; j++) {
      const c = data[i - j]!;
      if (c.low < minLow) minLow = c.low;
      if (c.high > maxHigh) maxHigh = c.high;
    }
    const range = maxHigh - minLow;
    const kVal = range === 0 ? 50 : ((data[i]!.close - minLow) / range) * 100;
    rawK.push({ time: data[i]!.time, value: kVal });
  }

  if (rawK.length < slowing) return { k: [], d: [] };
  const smoothK: { time: string; value: number }[] = [];
  for (let i = slowing - 1; i < rawK.length; i++) {
    let sum = 0;
    for (let j = 0; j < slowing; j++) {
      sum += rawK[i - j]!.value;
    }
    smoothK.push({ time: rawK[i]!.time, value: sum / slowing });
  }

  if (smoothK.length < dPeriod) return { k: [], d: [] };
  const dLine: { time: string; value: number }[] = [];
  for (let i = dPeriod - 1; i < smoothK.length; i++) {
    let sum = 0;
    for (let j = 0; j < dPeriod; j++) {
      sum += smoothK[i - j]!.value;
    }
    dLine.push({ time: smoothK[i]!.time, value: sum / dPeriod });
  }

  const validTimes = new Set(dLine.map((d) => d.time));
  return {
    k: smoothK.filter((x) => validTimes.has(x.time)),
    d: dLine,
  };
}

function calculateATR(data: CandleData[], period = 14) {
  if (data.length <= period) return [];
  const tr: number[] = [];
  for (let i = 0; i < data.length; i++) {
    if (i === 0) {
      tr.push(data[i]!.high - data[i]!.low);
    } else {
      const hl = data[i]!.high - data[i]!.low;
      const hc = Math.abs(data[i]!.high - data[i - 1]!.close);
      const lc = Math.abs(data[i]!.low - data[i - 1]!.close);
      tr.push(Math.max(hl, hc, lc));
    }
  }

  let sumTr = 0;
  for (let i = 0; i < period; i++) {
    sumTr += tr[i]!;
  }
  let currentAtr = sumTr / period;
  const atr: { time: string; value: number }[] = [];
  atr.push({ time: data[period - 1]!.time, value: currentAtr });

  for (let i = period; i < data.length; i++) {
    currentAtr = (currentAtr * (period - 1) + tr[i]!) / period;
    atr.push({ time: data[i]!.time, value: currentAtr });
  }
  return atr;
}

function calculateVWAP(data: CandleData[]) {
  const vwap: { time: string; value: number }[] = [];
  let cumTypicalPriceVol = 0;
  let cumVol = 0;
  let lastDay = '';

  for (let i = 0; i < data.length; i++) {
    const c = data[i]!;
    const dateStr = new Date(c.time).toISOString().split('T')[0]!;
    if (dateStr !== lastDay) {
      cumTypicalPriceVol = 0;
      cumVol = 0;
      lastDay = dateStr;
    }
    const typicalPrice = (c.high + c.low + c.close) / 3;
    cumTypicalPriceVol += typicalPrice * c.volume;
    cumVol += c.volume;
    vwap.push({
      time: c.time,
      value: cumVol === 0 ? typicalPrice : cumTypicalPriceVol / cumVol,
    });
  }
  return vwap;
}

// ─── Drawing Tools Types ───────────────────────────────────────────────────

interface DrawingItem {
  id: string;
  type: 'horizontal' | 'trend' | 'rectangle' | 'fib';
  t1?: number;
  p1?: number;
  t2?: number;
  p2?: number;
  price?: number;
}

export function TradingChart({
  candles,
  markers = [],
  priceLines = [],
  height = 500,
  showVolume = true,
  onCandleHover,
  onMarkerClick,
  replayIndex,
  className,
  isLoading = false,
  timeframe = '1h',
  onTimeframeChange,
  liveCandle = null,
  showDelta = false,
}: TradingChartProps) {
  // First candle of the data set last drawn: tells a new data set (jump to
  // the newest candle) from the same one growing (leave the user's scroll alone).
  const datasetStartRef = useRef<number | null>(null);
  const lastDrawnTimeRef = useRef<number>(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<CandleSeries | null>(null);
  const volumeRef = useRef<VolumeSeries | null>(null);
  const deltaRef = useRef<VolumeSeries | null>(null);
  const markersRef = useRef<MarkersPlugin | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const onHoverRef = useRef(onCandleHover);
  const onMarkerClickRef = useRef(onMarkerClick);

  // ─── Local State for Indicators & Drawings ────────────────────────────────
  const [activeIndicators, setActiveIndicators] = useState<string[]>([]);
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const [drawOpen, setDrawOpen] = useState(false);
  const [activeTool, setActiveTool] = useState<DrawingItem['type'] | null>(null);
  const [drawings, setDrawings] = useState<DrawingItem[]>([]);
  const [tempDrawing, setTempDrawing] = useState<{
    type: DrawingItem['type'];
    t1: number;
    p1: number;
    t2: number;
    p2: number;
  } | null>(null);
  const [viewportVersion, setViewportVersion] = useState(0);

  const indicatorSeriesRef = useRef<ISeriesApi<any>[]>([]);

  // Keep latest callback refs without re-mounting the chart
  useEffect(() => {
    onHoverRef.current = onCandleHover;
  }, [onCandleHover]);

  useEffect(() => {
    onMarkerClickRef.current = onMarkerClick;
  }, [onMarkerClick]);

  // Mount chart once
  useEffect(() => {
    if (!containerRef.current) return;

    const chart = createChart(containerRef.current, {
      width: containerRef.current.clientWidth,
      height: Math.max(200, height - 48), // Subtract header height
      layout: {
        background: { type: ColorType.Solid, color: '#0D1117' },
        textColor: '#8B949E',
        fontSize: 11,
        fontFamily: 'Inter, sans-serif',
      },
      grid: {
        vertLines: { color: '#21262D' },
        horzLines: { color: '#21262D' },
      },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { color: '#8B949E', labelBackgroundColor: '#21262D' },
        horzLine: { color: '#8B949E', labelBackgroundColor: '#21262D' },
      },
      rightPriceScale: {
        borderColor: '#30363D',
      },
      timeScale: {
        borderColor: '#30363D',
        timeVisible: true,
        secondsVisible: false,
      },
      handleScroll: true,
      handleScale: true,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#3FB950',
      downColor: '#F78166',
      borderUpColor: '#3FB950',
      borderDownColor: '#F78166',
      wickUpColor: '#3FB950',
      wickDownColor: '#F78166',
    });

    if (showVolume) {
      const volSeries = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: 'volume',
        color: 'rgba(63, 185, 80, 0.3)',
      });
      chart.priceScale('volume').applyOptions({
        scaleMargins: { top: 0.85, bottom: 0 },
      });
      volumeRef.current = volSeries;
    }

    if (showDelta) {
      deltaRef.current = chart.addSeries(
        HistogramSeries,
        { priceFormat: { type: 'volume' }, title: 'Delta', lastValueVisible: false, priceLineVisible: false },
        1
      );
      chart.panes()[1]?.setStretchFactor(0.2);
      chart.panes()[0]?.setStretchFactor(0.8);
    }

    markersRef.current = createSeriesMarkers(candleSeries, []);
    candleRef.current = candleSeries;
    chartRef.current = chart;

    // Subscriptions
    chart.timeScale().subscribeVisibleTimeRangeChange(() => {
      setViewportVersion((v) => v + 1);
    });

    const handleHover = (param: MouseEventParams<Time>) => {
      const cb = onHoverRef.current;
      if (!cb) return;
      if (param.time && param.seriesData.size > 0) {
        const data = param.seriesData.get(candleSeries) as
          | { open: number; high: number; low: number; close: number }
          | undefined;
        if (data) {
          const seconds = typeof param.time === 'number' ? param.time : null;
          const match =
            seconds != null
              ? candlesRef.current.find((c) => toUTC(c.time) === seconds)
              : undefined;
          cb(match ?? null);
        } else {
          cb(null);
        }
      } else {
        cb(null);
      }
    };
    chart.subscribeCrosshairMove(handleHover);

    const handleClick = (param: MouseEventParams<Time>) => {
      const cb = onMarkerClickRef.current;
      if (!cb || !param.time) return;
      const seconds = typeof param.time === 'number' ? param.time : null;
      if (seconds == null) return;
      const allMarkers = markersStateRef.current;
      const hit = allMarkers.find((m) => toUTC(m.time) === seconds);
      if (hit) cb(hit.signalId);
    };
    chart.subscribeClick(handleClick);

    const resizeObs = new ResizeObserver(() => {
      if (containerRef.current && chartRef.current) {
        chartRef.current.applyOptions({
          width: containerRef.current.clientWidth,
          height: Math.max(200, containerRef.current.clientHeight),
        });
        setViewportVersion((v) => v + 1);
      }
    });
    resizeObs.observe(containerRef.current);

    return () => {
      resizeObs.disconnect();
      chart.remove();
      candleRef.current = null;
      volumeRef.current = null;
      deltaRef.current = null;
      markersRef.current = null;
      priceLinesRef.current = [];
      chartRef.current = null;
    };
  }, [height, showVolume, showDelta]);

  // Handle outside click of dropdowns
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-dropdown]')) {
        setIndicatorsOpen(false);
        setDrawOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Handle escape to cancel drawing
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveTool(null);
        setTempDrawing(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const candlesRef = useRef<CandleData[]>(candles);
  const markersStateRef = useRef<SignalMarker[]>(markers);

  useEffect(() => {
    candlesRef.current = candles;
  }, [candles]);

  useEffect(() => {
    markersStateRef.current = markers;
  }, [markers]);

  // Determine the visible slice for replay mode
  const visibleCandles = useMemo(() => {
    if (replayIndex === undefined) return candles;
    if (candles.length === 0) return candles;
    const idx = Math.min(Math.max(replayIndex, 0), candles.length - 1);
    return candles.slice(0, idx + 1);
  }, [candles, replayIndex]);

  // Update candle + volume data
  useEffect(() => {
    if (!candleRef.current) return;

    if (visibleCandles.length === 0) {
      candleRef.current.setData([]);
      volumeRef.current?.setData([]);
      deltaRef.current?.setData([]);
      datasetStartRef.current = null;
      lastDrawnTimeRef.current = 0;
      return;
    }

    const candleData = visibleCandles.map((c) => ({
      time: toUTC(c.time),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    candleRef.current.setData(candleData);

    if (volumeRef.current) {
      const volumeData = visibleCandles.map((c) => ({
        time: toUTC(c.time),
        value: c.volume,
        color: c.close >= c.open ? 'rgba(63, 185, 80, 0.35)' : 'rgba(247, 129, 102, 0.35)',
      }));
      volumeRef.current.setData(volumeData);
    }
    deltaRef.current?.setData(visibleCandles.map(deltaPoint));

    const firstTime = candleData[0]!.time as number;
    const lastTime = candleData[candleData.length - 1]!.time as number;
    const span = lastTime - firstTime;
    const previousStart = datasetStartRef.current;
    // Same data set = same start, give or take older history being prepended.
    const isNewDataset =
      previousStart === null || Math.abs(firstTime - previousStart) > Math.max(span, 1) * 0.9;
    datasetStartRef.current = firstTime;
    lastDrawnTimeRef.current = lastTime;

    if (replayIndex === undefined && isNewDataset) {
      chartRef.current?.timeScale().scrollToRealTime();
    }
  }, [visibleCandles, replayIndex, showDelta]);

  // Redraw the forming candle in place. update() only accepts the newest bar
  // or a later one, so anything older than what is drawn is ignored.
  useEffect(() => {
    if (!liveCandle || !candleRef.current || replayIndex !== undefined) return;
    const time = toUTC(liveCandle.time);
    if ((time as number) < lastDrawnTimeRef.current) return;
    try {
      candleRef.current.update({
        time,
        open: liveCandle.open,
        high: liveCandle.high,
        low: liveCandle.low,
        close: liveCandle.close,
      });
      volumeRef.current?.update({
        time,
        value: liveCandle.volume,
        color:
          liveCandle.close >= liveCandle.open ? 'rgba(63, 185, 80, 0.35)' : 'rgba(247, 129, 102, 0.35)',
      });
      deltaRef.current?.update(deltaPoint(liveCandle));
      lastDrawnTimeRef.current = time as number;
    } catch {
      // The series was reset between renders; the next tick draws it.
    }
  }, [liveCandle, visibleCandles, replayIndex]);

  // Update Technical Indicators
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !candleRef.current || visibleCandles.length === 0) return;

    // Clear previous indicators
    for (const s of indicatorSeriesRef.current) {
      try {
        chart.removeSeries(s);
      } catch {
        // ignore
      }
    }
    indicatorSeriesRef.current = [];

    activeIndicators.forEach((ind) => {
      if (ind === 'EMA9') {
        const data = calculateEMA(visibleCandles, 9);
        const series = chart.addSeries(LineSeries, {
          color: '#58A6FF',
          lineWidth: 2,
          title: 'EMA(9)',
        });
        series.setData(data.map((d) => ({ time: toUTC(d.time), value: d.value })));
        indicatorSeriesRef.current.push(series);
      } else if (ind === 'EMA21') {
        const data = calculateEMA(visibleCandles, 21);
        const series = chart.addSeries(LineSeries, {
          color: '#FFD60A',
          lineWidth: 2,
          title: 'EMA(21)',
        });
        series.setData(data.map((d) => ({ time: toUTC(d.time), value: d.value })));
        indicatorSeriesRef.current.push(series);
      } else if (ind === 'EMA50') {
        const data = calculateEMA(visibleCandles, 50);
        const series = chart.addSeries(LineSeries, {
          color: '#FF9F0A',
          lineWidth: 2,
          title: 'EMA(50)',
        });
        series.setData(data.map((d) => ({ time: toUTC(d.time), value: d.value })));
        indicatorSeriesRef.current.push(series);
      } else if (ind === 'EMA200') {
        const data = calculateEMA(visibleCandles, 200);
        const series = chart.addSeries(LineSeries, {
          color: '#BF5AF2',
          lineWidth: 2,
          title: 'EMA(200)',
        });
        series.setData(data.map((d) => ({ time: toUTC(d.time), value: d.value })));
        indicatorSeriesRef.current.push(series);
      } else if (ind === 'SMA20') {
        const data = calculateSMA(visibleCandles, 20);
        const series = chart.addSeries(LineSeries, {
          color: '#30D5C8',
          lineWidth: 2,
          title: 'SMA(20)',
        });
        series.setData(data.map((d) => ({ time: toUTC(d.time), value: d.value })));
        indicatorSeriesRef.current.push(series);
      } else if (ind === 'SMA50') {
        const data = calculateSMA(visibleCandles, 50);
        const series = chart.addSeries(LineSeries, {
          color: '#007AFF',
          lineWidth: 2,
          title: 'SMA(50)',
        });
        series.setData(data.map((d) => ({ time: toUTC(d.time), value: d.value })));
        indicatorSeriesRef.current.push(series);
      } else if (ind === 'Bollinger') {
        const { upper, middle, lower } = calculateBollingerBands(visibleCandles, 20, 2);
        
        const sMiddle = chart.addSeries(LineSeries, {
          color: 'rgba(255, 255, 255, 0.3)',
          lineWidth: 1,
          title: 'BB Middle',
        });
        sMiddle.setData(middle.map((d) => ({ time: toUTC(d.time), value: d.value })));
        indicatorSeriesRef.current.push(sMiddle);

        const sUpper = chart.addSeries(LineSeries, {
          color: 'rgba(88, 166, 255, 0.4)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          title: 'BB Upper',
        });
        sUpper.setData(upper.map((d) => ({ time: toUTC(d.time), value: d.value })));
        indicatorSeriesRef.current.push(sUpper);

        const sLower = chart.addSeries(LineSeries, {
          color: 'rgba(88, 166, 255, 0.4)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          title: 'BB Lower',
        });
        sLower.setData(lower.map((d) => ({ time: toUTC(d.time), value: d.value })));
        indicatorSeriesRef.current.push(sLower);
      } else if (ind === 'RSI') {
        const data = calculateRSI(visibleCandles, 14);
        const series = chart.addSeries(LineSeries, {
          color: '#BC96FF',
          lineWidth: 2,
          priceScaleId: 'rsi',
          title: 'RSI(14)',
        });
        series.setData(data.map((d) => ({ time: toUTC(d.time), value: d.value })));
        chart.priceScale('rsi').applyOptions({
          scaleMargins: { top: 0.72, bottom: 0.08 },
        });
        indicatorSeriesRef.current.push(series);
      } else if (ind === 'MACD') {
        const { macdLine, signal: sigL, histogram: histL } = calculateMACD(visibleCandles, 12, 26, 9);
        
        const sMacd = chart.addSeries(LineSeries, {
          color: '#58D68D',
          lineWidth: 2,
          priceScaleId: 'macd',
          title: 'MACD',
        });
        sMacd.setData(macdLine.map((d) => ({ time: toUTC(d.time), value: d.value })));
        indicatorSeriesRef.current.push(sMacd);

        const sSig = chart.addSeries(LineSeries, {
          color: '#F5B041',
          lineWidth: 2,
          priceScaleId: 'macd',
          title: 'Signal',
        });
        sSig.setData(sigL.map((d) => ({ time: toUTC(d.time), value: d.value })));
        indicatorSeriesRef.current.push(sSig);

        const sHist = chart.addSeries(HistogramSeries, {
          priceScaleId: 'macd',
          title: 'Hist',
        });
        sHist.setData(histL.map((d) => ({
          time: toUTC(d.time),
          value: d.value,
          color: d.value >= 0 ? 'rgba(88, 214, 141, 0.4)' : 'rgba(231, 76, 60, 0.4)',
        })));
        chart.priceScale('macd').applyOptions({
          scaleMargins: { top: 0.74, bottom: 0.06 },
        });
        indicatorSeriesRef.current.push(sHist);
      } else if (ind === 'Stochastic') {
        const { k, d } = calculateStochastic(visibleCandles, 14, 3, 3);
        
        const sK = chart.addSeries(LineSeries, {
          color: '#85C1E9',
          lineWidth: 2,
          priceScaleId: 'stoch',
          title: '%K',
        });
        sK.setData(k.map((x) => ({ time: toUTC(x.time), value: x.value })));
        indicatorSeriesRef.current.push(sK);

        const sD = chart.addSeries(LineSeries, {
          color: '#F1948A',
          lineWidth: 2,
          priceScaleId: 'stoch',
          title: '%D',
        });
        sD.setData(d.map((x) => ({ time: toUTC(x.time), value: x.value })));
        chart.priceScale('stoch').applyOptions({
          scaleMargins: { top: 0.72, bottom: 0.08 },
        });
        indicatorSeriesRef.current.push(sD);
      } else if (ind === 'ATR') {
        const data = calculateATR(visibleCandles, 14);
        const series = chart.addSeries(LineSeries, {
          color: '#EC7063',
          lineWidth: 2,
          priceScaleId: 'atr',
          title: 'ATR(14)',
        });
        series.setData(data.map((d) => ({ time: toUTC(d.time), value: d.value })));
        chart.priceScale('atr').applyOptions({
          scaleMargins: { top: 0.72, bottom: 0.08 },
        });
        indicatorSeriesRef.current.push(series);
      } else if (ind === 'VWAP') {
        const data = calculateVWAP(visibleCandles);
        const series = chart.addSeries(LineSeries, {
          color: '#A569BD',
          lineWidth: 2,
          title: 'VWAP',
        });
        series.setData(data.map((d) => ({ time: toUTC(d.time), value: d.value })));
        indicatorSeriesRef.current.push(series);
      }
    });

    return () => {
      // Clean up indicators when unmounting or changing
      for (const s of indicatorSeriesRef.current) {
        try {
          chart.removeSeries(s);
        } catch {
          // ignore
        }
      }
      indicatorSeriesRef.current = [];
    };
  }, [visibleCandles, activeIndicators]);

  // Update markers
  useEffect(() => {
    if (!markersRef.current) return;

    const cutoff =
      visibleCandles.length > 0
        ? new Date(visibleCandles[visibleCandles.length - 1]!.time).getTime()
        : Infinity;

    const visibleMarkers = markers.filter((m) => new Date(m.time).getTime() <= cutoff);

    const tvMarkers: SeriesMarker<Time>[] = visibleMarkers
      .map((m) => {
        const isEntry = m.type === 'entry';
        const isLong = m.direction === 'long';
        return {
          time: toUTC(m.time),
          position: (isEntry
            ? (isLong ? 'belowBar' : 'aboveBar')
            : (isLong ? 'aboveBar' : 'belowBar')
          ) as 'belowBar' | 'aboveBar',
          color: m.color,
          shape: (isEntry
            ? (isLong ? 'arrowUp' : 'arrowDown')
            : (isLong ? 'arrowDown' : 'arrowUp')
          ) as 'arrowUp' | 'arrowDown',
          text: m.label,
          size: 1,
        };
      })
      .sort((a, b) => (a.time as number) - (b.time as number));

    markersRef.current.setMarkers(tvMarkers);
  }, [markers, visibleCandles]);

  // Update price lines (SL / TP / Entry horizontal lines)
  useEffect(() => {
    const series = candleRef.current;
    if (!series) return;

    for (const line of priceLinesRef.current) {
      try {
        series.removePriceLine(line);
      } catch {
        // ignore
      }
    }
    priceLinesRef.current = [];

    for (const pl of priceLines) {
      const lineStyle =
        pl.lineStyle === 0
          ? LineStyle.Solid
          : pl.lineStyle === 1
          ? LineStyle.Dotted
          : pl.lineStyle === 3
          ? LineStyle.LargeDashed
          : pl.lineStyle === 4
          ? LineStyle.SparseDotted
          : LineStyle.Dashed;

      const created = series.createPriceLine({
        price: pl.price,
        color: pl.color,
        lineWidth: pl.lineWidth as 1 | 2 | 3 | 4,
        lineStyle,
        axisLabelVisible: pl.axisLabelVisible,
        title: pl.title,
      });
      priceLinesRef.current.push(created);
    }
  }, [priceLines]);

  // ─── Drawing Tools SVG Event Handlers ─────────────────────────────────────

  const handleSvgMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    const chart = chartRef.current;
    const candleSeries = candleRef.current;
    if (!chart || !candleSeries || !activeTool) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    const time = chart.timeScale().coordinateToTime(clickX) as number | null;
    const price = candleSeries.coordinateToPrice(clickY) as number | null;

    if (time == null || price == null) return;

    if (activeTool === 'horizontal') {
      const newDrawing: DrawingItem = {
        id: crypto.randomUUID(),
        type: 'horizontal',
        price,
      };
      setDrawings((prev) => [...prev, newDrawing]);
      setActiveTool(null);
    } else {
      if (!tempDrawing) {
        setTempDrawing({
          type: activeTool,
          t1: time,
          p1: price,
          t2: time,
          p2: price,
        });
      } else {
        const newDrawing: DrawingItem = {
          id: crypto.randomUUID(),
          type: tempDrawing.type,
          t1: tempDrawing.t1,
          p1: tempDrawing.p1,
          t2: time,
          p2: price,
        };
        setDrawings((prev) => [...prev, newDrawing]);
        setTempDrawing(null);
        setActiveTool(null);
      }
    }
  };

  const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const chart = chartRef.current;
    const candleSeries = candleRef.current;
    if (!chart || !candleSeries || !activeTool || !tempDrawing) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    const time = chart.timeScale().coordinateToTime(clickX) as number | null;
    const price = candleSeries.coordinateToPrice(clickY) as number | null;

    if (time == null || price == null) return;

    setTempDrawing((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        t2: time,
        p2: price,
      };
    });
  };

  const renderDrawings = () => {
    const chart = chartRef.current;
    const candleSeries = candleRef.current;
    if (!chart || !candleSeries) return null;

    const items = [...drawings];
    if (tempDrawing) {
      items.push({
        id: 'temp',
        ...tempDrawing,
      });
    }

    return items.map((draw) => {
      if (draw.type === 'horizontal') {
        if (draw.price == null) return null;
        const y = candleSeries.priceToCoordinate(draw.price);
        if (y == null) return null;
        return (
          <g key={draw.id}>
            <line
              x1="0"
              y1={y}
              x2="100%"
              y2={y}
              stroke="#58A6FF"
              strokeWidth="1.5"
              strokeDasharray="4,4"
            />
            <text
              x="10"
              y={y - 5}
              fill="#58A6FF"
              fontSize="10"
              fontFamily="monospace"
            >
              {draw.price.toFixed(2)}
            </text>
          </g>
        );
      }

      if (draw.t1 == null || draw.p1 == null || draw.t2 == null || draw.p2 == null) {
        return null;
      }

      const x1 = chart.timeScale().timeToCoordinate(draw.t1 as any);
      const y1 = candleSeries.priceToCoordinate(draw.p1);
      const x2 = chart.timeScale().timeToCoordinate(draw.t2 as any);
      const y2 = candleSeries.priceToCoordinate(draw.p2);

      if (x1 == null || y1 == null || x2 == null || y2 == null) return null;

      if (draw.type === 'trend') {
        return (
          <line
            key={draw.id}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="#FF9F0A"
            strokeWidth="2"
          />
        );
      }

      if (draw.type === 'rectangle') {
        const x = Math.min(x1, x2);
        const y = Math.min(y1, y2);
        const w = Math.abs(x1 - x2);
        const h = Math.abs(y1 - y2);
        return (
          <rect
            key={draw.id}
            x={x}
            y={y}
            width={w}
            height={h}
            fill="rgba(255, 159, 10, 0.12)"
            stroke="#FF9F0A"
            strokeWidth="1.5"
          />
        );
      }

      if (draw.type === 'fib') {
        const levels = [
          { label: '0.000', ratio: 0, color: '#FF453A' },
          { label: '0.236', ratio: 0.236, color: '#FF9F0A' },
          { label: '0.382', ratio: 0.382, color: '#30D5C8' },
          { label: '0.500', ratio: 0.500, color: '#30D5C8' },
          { label: '0.618', ratio: 0.618, color: '#BF5AF2' },
          { label: '0.786', ratio: 0.786, color: '#58A6FF' },
          { label: '1.000', ratio: 1, color: '#FF453A' },
        ];

        return (
          <g key={draw.id}>
            <line
              x1={x1}
              y1={y1}
              x2={x1}
              y2={y2}
              stroke="rgba(255, 255, 255, 0.2)"
              strokeWidth="1"
              strokeDasharray="2,2"
            />
            {levels.map((level) => {
              const priceVal = draw.p1! + (draw.p2! - draw.p1!) * level.ratio;
              const yLevel = candleSeries.priceToCoordinate(priceVal);
              if (yLevel == null) return null;

              const startX = Math.min(x1, x2);
              const endX = Math.max(x1, x2);

              return (
                <g key={level.label}>
                  <line
                    x1={startX}
                    y1={yLevel}
                    x2={endX}
                    y2={yLevel}
                    stroke={level.color}
                    strokeWidth="1"
                    strokeOpacity="0.8"
                  />
                  <text
                    x={startX + 5}
                    y={yLevel - 4}
                    fill={level.color}
                    fontSize="9"
                    fontFamily="monospace"
                    fillOpacity="0.8"
                  >
                    Fib {level.label} ({priceVal.toFixed(2)})
                  </text>
                </g>
              );
            })}
          </g>
        );
      }

      return null;
    });
  };

  const indicatorList = [
    { id: 'EMA9', name: 'EMA(9)', category: 'Trend' },
    { id: 'EMA21', name: 'EMA(21)', category: 'Trend' },
    { id: 'EMA50', name: 'EMA(50)', category: 'Trend' },
    { id: 'EMA200', name: 'EMA(200)', category: 'Trend' },
    { id: 'SMA20', name: 'SMA(20)', category: 'Trend' },
    { id: 'SMA50', name: 'SMA(50)', category: 'Trend' },
    { id: 'Bollinger', name: 'Bollinger Bands(20,2)', category: 'Trend' },
    { id: 'RSI', name: 'RSI(14)', category: 'Momentum' },
    { id: 'MACD', name: 'MACD(12,26,9)', category: 'Momentum' },
    { id: 'Stochastic', name: 'Stochastic(14,3,3)', category: 'Momentum' },
    { id: 'ATR', name: 'ATR(14)', category: 'Volatility' },
    { id: 'VWAP', name: 'VWAP', category: 'Volume' },
  ];

  const categories = ['Trend', 'Momentum', 'Volatility', 'Volume'];

  return (
    <div
      ref={chartContainerRef}
      className={cn(
        'flex flex-col w-full bg-[#0D1117] border border-[#30363D] rounded-lg overflow-hidden relative',
        className
      )}
      style={{ height: `${height}px` }}
    >
      {/* ─── Chart Header (48px height) ──────────────────────────────────────── */}
      <div className="h-12 border-b border-[#30363D] px-4 flex items-center justify-between select-none bg-[#161B22] flex-shrink-0 z-20">
        {/* Left: Timeframe Selector */}
        <div className="flex items-center bg-bg-elevated border border-border-default rounded-md p-0.5">
          {['1m', '5m', '15m', '1h', '4h', '1d', '1w'].map((t) => {
            const label = t === '1d' ? '1D' : t === '1w' ? '1W' : t;
            return (
              <button
                key={t}
                onClick={() => onTimeframeChange?.(t)}
                className={cn(
                  'px-2.5 py-1 text-[11px] font-bold rounded transition-colors font-mono',
                  timeframe === t
                    ? 'bg-accent-blue text-white shadow-sm font-extrabold'
                    : 'text-text-secondary hover:text-text-primary'
                )}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Right: Indicators and Drawing dropdowns */}
        <div className="flex items-center gap-2">
          {/* Indicators Toggle */}
          <div className="relative" data-dropdown>
            <button
              onClick={() => {
                setIndicatorsOpen((o) => !o);
                setDrawOpen(false);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-bg-elevated hover:bg-bg-elevated/80 border border-border-default text-xs font-semibold text-text-primary transition-colors"
            >
              <LineChart className="w-3.5 h-3.5 text-text-secondary" />
              <span>Indicators</span>
              <ChevronDown className="w-3.5 h-3.5 text-text-secondary" />
            </button>
            {indicatorsOpen && (
              <div className="absolute right-0 top-full mt-1.5 z-50 w-72 bg-bg-surface border border-border-default rounded-lg shadow-2xl p-3 max-h-[440px] overflow-y-auto">
                <div className="text-xs font-bold text-text-secondary mb-2 uppercase tracking-wider">
                  Select Technical Indicators
                </div>
                {categories.map((cat) => {
                  const list = indicatorList.filter((ind) => ind.category === cat);
                  return (
                    <div key={cat} className="mb-3 last:mb-0">
                      <div className="text-[10px] font-bold text-accent-blue uppercase tracking-wider mb-1">
                        {cat}
                      </div>
                      <div className="grid grid-cols-2 gap-1">
                        {list.map((ind) => {
                          const active = activeIndicators.includes(ind.id);
                          return (
                            <button
                              key={ind.id}
                              onClick={() => {
                                setActiveIndicators((prev) =>
                                  prev.includes(ind.id)
                                    ? prev.filter((i) => i !== ind.id)
                                    : [...prev, ind.id]
                                );
                              }}
                              className={cn(
                                'text-left px-2 py-1 rounded text-xs font-medium border transition-all truncate',
                                active
                                  ? 'bg-accent-blue/15 border-accent-blue text-accent-blue font-bold shadow-sm'
                                  : 'bg-bg-elevated border-border-default text-text-secondary hover:bg-bg-base hover:text-text-primary'
                              )}
                            >
                              {ind.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Drawings dropdown */}
          <div className="relative" data-dropdown>
            <button
              onClick={() => {
                setDrawOpen((o) => !o);
                setIndicatorsOpen(false);
              }}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-semibold transition-colors',
                activeTool
                  ? 'bg-accent-blue/15 border-accent-blue text-accent-blue font-bold'
                  : 'bg-bg-elevated border-border-default text-text-primary hover:bg-bg-elevated/80'
              )}
            >
              <Brush className="w-3.5 h-3.5 text-text-secondary" />
              <span>Draw</span>
              <ChevronDown className="w-3.5 h-3.5 text-text-secondary" />
            </button>
            {drawOpen && (
              <div className="absolute right-0 top-full mt-1.5 z-50 w-52 bg-bg-surface border border-border-default rounded-lg shadow-2xl p-1.5 flex flex-col gap-0.5">
                {[
                  { id: 'horizontal', name: 'Horizontal Line' },
                  { id: 'trend', name: 'Trend Line' },
                  { id: 'rectangle', name: 'Rectangle' },
                  { id: 'fib', name: 'Fibonacci Retracement' },
                ].map((tool) => (
                  <button
                    key={tool.id}
                    onClick={() => {
                      setActiveTool(
                        activeTool === tool.id ? null : (tool.id as DrawingItem['type'])
                      );
                      setTempDrawing(null);
                      setDrawOpen(false);
                    }}
                    className={cn(
                      'text-left px-2.5 py-1.5 rounded text-xs transition-colors',
                      activeTool === tool.id
                        ? 'bg-accent-blue/15 text-accent-blue font-bold'
                        : 'text-text-primary hover:bg-bg-elevated'
                    )}
                  >
                    {tool.name}
                  </button>
                ))}
                {drawings.length > 0 && (
                  <>
                    <div className="h-px bg-border-default my-1" />
                    <button
                      onClick={() => {
                        setDrawings([]);
                        setTempDrawing(null);
                        setDrawOpen(false);
                      }}
                      className="text-left px-2.5 py-1.5 rounded text-xs text-rose-400 hover:bg-rose-500/10 flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear All Drawings</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ─── Main Chart Panel (Remaining height) ─────────────────────────────── */}
      <div className="relative flex-1 min-h-0">
        <div ref={containerRef} className="w-full h-full" />

        {/* Loading overlay spinner */}
        {isLoading && (
          <div className="absolute inset-0 bg-[#0D1117]/85 backdrop-blur-[1px] flex flex-col items-center justify-center text-text-secondary gap-3 z-30">
            <Loader2 className="w-8 h-8 text-accent-blue animate-spin" />
            <span className="text-xs font-semibold font-mono tracking-wider uppercase text-text-primary">
              Fetching candles...
            </span>
          </div>
        )}

        {/* Empty state overlay message */}
        {!isLoading && candles.length === 0 && (
          <div className="absolute inset-0 bg-[#0D1117] flex flex-col items-center justify-center text-text-secondary gap-3 px-4 text-center z-20">
            <Database className="w-12 h-12 text-text-secondary/30" />
            <p className="text-sm font-semibold text-text-primary">
              No data — run data sync
            </p>
            <p className="text-xs text-text-secondary/70 max-w-sm">
              No OHLCV historical candle data was found for this symbol/timeframe. Run the master data sync.
            </p>
            <Link
              href="/data"
              className="mt-1 text-xs text-accent-blue hover:underline font-bold"
            >
              Go to Data Sync →
            </Link>
          </div>
        )}

        {/* SVG Drawing Overlay */}
        {chartRef.current && (
          <svg
            ref={svgRef}
            className={cn(
              'absolute inset-0 w-full h-full pointer-events-none select-none z-10',
              activeTool && 'pointer-events-auto cursor-crosshair'
            )}
            onMouseDown={handleSvgMouseDown}
            onMouseMove={handleSvgMouseMove}
          >
            {renderDrawings()}
          </svg>
        )}
      </div>

      {/* active tool helper text bar */}
      {activeTool && (
        <div className="absolute bottom-3 left-3 z-15 bg-[#161B22]/90 border border-accent-blue/30 text-accent-blue text-[10px] font-mono px-2 py-1 rounded shadow-lg flex items-center gap-1.5">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent-blue animate-ping" />
          <span>
            Drawing {activeTool.toUpperCase()}:{' '}
            {activeTool === 'horizontal' ? 'Click on chart' : 'Click start & click end (ESC to cancel)'}
          </span>
        </div>
      )}
    </div>
  );
}

export default TradingChart;
