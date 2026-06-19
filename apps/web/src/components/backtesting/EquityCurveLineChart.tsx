'use client';

import React, { useEffect, useRef } from 'react';
import {
  createChart,
  ColorType,
  IChartApi,
  LineSeries,
  UTCTimestamp,
} from 'lightweight-charts';

interface EquityPoint {
  time: number;
  value: number;
}

interface EquityCurveLineChartProps {
  data: EquityPoint[];
  initialCapital: number;
}

/**
 * Two-segment line chart:
 *  - Green where equity is at or above the starting capital
 *  - Red   where equity is below
 */
export function EquityCurveLineChart({ data, initialCapital }: EquityCurveLineChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: '#161B22' },
        textColor: '#8B949E',
        fontSize: 11,
        fontFamily: 'Inter, sans-serif',
      },
      grid: {
        vertLines: { color: 'rgba(48, 54, 61, 0.3)' },
        horzLines: { color: 'rgba(48, 54, 61, 0.3)' },
      },
      rightPriceScale: {
        borderColor: '#30363D',
        autoScale: true,
      },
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
      height: 360,
    });

    chartRef.current = chart;

    const greenSeries = chart.addSeries(LineSeries, {
      color: '#3FB950',
      lineWidth: 2,
      priceLineVisible: false,
    });
    const redSeries = chart.addSeries(LineSeries, {
      color: '#F78166',
      lineWidth: 2,
      priceLineVisible: false,
    });

    // Split the curve into green (above start) and red (below start) segments.
    // Each segment is a contiguous run where the curve is on the same side of
    // the initial capital baseline.
    const greenData: { time: UTCTimestamp; value: number }[] = [];
    const redData: { time: UTCTimestamp; value: number }[] = [];

    let prevSide: 'above' | 'below' | null = null;
    for (let i = 0; i < data.length; i++) {
      const point = data[i];
      if (!point) continue;
      const side: 'above' | 'below' = point.value >= initialCapital ? 'above' : 'below';

      if (prevSide !== null && prevSide !== side) {
        // Interpolate the crossing point with the previous point so the
        // two series connect visually.
        const prev = data[i - 1];
        if (prev) {
          const ratio =
            (initialCapital - prev.value) / (point.value - prev.value || 1);
          const crossedTime =
            prev.time + (point.time - prev.time) * ratio;

          if (prevSide === 'above') {
            greenData.push({ time: prev.time as UTCTimestamp, value: prev.value });
            greenData.push({ time: crossedTime as UTCTimestamp, value: initialCapital });
            redData.push({ time: crossedTime as UTCTimestamp, value: initialCapital });
            redData.push({ time: point.time as UTCTimestamp, value: point.value });
          } else {
            redData.push({ time: prev.time as UTCTimestamp, value: prev.value });
            redData.push({ time: crossedTime as UTCTimestamp, value: initialCapital });
            greenData.push({ time: crossedTime as UTCTimestamp, value: initialCapital });
            greenData.push({ time: point.time as UTCTimestamp, value: point.value });
          }
        }
      } else {
        if (side === 'above') {
          greenData.push({ time: point.time as UTCTimestamp, value: point.value });
        } else {
          redData.push({ time: point.time as UTCTimestamp, value: point.value });
        }
      }
      prevSide = side;
    }

    greenSeries.setData(greenData);
    redSeries.setData(redData);

    // Baseline at starting capital
    const baselineSeries = chart.addSeries(LineSeries, {
      color: 'rgba(139, 148, 158, 0.4)',
      lineWidth: 1,
      lineStyle: 2,
      priceLineVisible: false,
    });
    if (data.length > 0) {
      const first = data[0];
      const last = data[data.length - 1];
      if (first && last) {
        baselineSeries.setData([
          { time: first.time as UTCTimestamp, value: initialCapital },
          { time: last.time as UTCTimestamp, value: initialCapital },
        ]);
      }
    }

    chart.timeScale().fitContent();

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
  }, [data, initialCapital]);

  if (data.length === 0) {
    return (
      <div className="w-full rounded-xl border border-border-default bg-bg-surface p-8 text-center text-xs text-text-secondary">
        No equity data available
      </div>
    );
  }

  return (
    <div className="w-full rounded-xl border border-border-default bg-bg-surface overflow-hidden p-4 shadow-inner">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-text-primary">
          Portfolio Equity Curve
        </h3>
        <div className="text-[10px] text-text-secondary bg-bg-elevated px-2 py-0.5 rounded-md border border-border-default">
          Scroll to zoom • Drag to navigate
        </div>
      </div>
      <div ref={containerRef} style={{ height: 360 }} />
    </div>
  );
}
