'use client';

import React, { useEffect, useRef } from 'react';
import { createChart, ColorType, IChartApi, ISeriesApi, AreaSeries, UTCTimestamp } from 'lightweight-charts';

interface ChartDataPoint {
  time: number;
  value: number;
}

interface EquityCurveChartProps {
  data: ChartDataPoint[];
  isProfit: boolean;
}

export function EquityCurveChart({ data, isProfit }: EquityCurveChartProps) {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Area'> | null>(null);

  useEffect(() => {
    if (!chartContainerRef.current) return;

    // Harmonious design theme matching Quant-OS
    const themeColors = {
      lineColor: isProfit ? '#3FB950' : '#F78166', // accent-green or accent-orange
      topColor: isProfit ? 'rgba(63, 185, 80, 0.25)' : 'rgba(247, 129, 102, 0.25)',
      bottomColor: isProfit ? 'rgba(63, 185, 80, 0.01)' : 'rgba(247, 129, 102, 0.01)',
      backgroundColor: '#161B22', // bg-surface
      textColor: '#8B949E', // text-secondary
      borderColor: '#30363D', // border-default
    };

    // Create chart
    const chart = createChart(chartContainerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: themeColors.backgroundColor },
        textColor: themeColors.textColor,
        fontSize: 11,
        fontFamily: 'Inter, sans-serif',
      },
      grid: {
        vertLines: { color: 'rgba(48, 54, 61, 0.3)' },
        horzLines: { color: 'rgba(48, 54, 61, 0.3)' },
      },
      rightPriceScale: {
        borderColor: themeColors.borderColor,
        autoScale: true,
      },
      timeScale: {
        borderColor: themeColors.borderColor,
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: {
        vertLine: {
          color: themeColors.borderColor,
          width: 1,
          style: 1,
        },
        horzLine: {
          color: themeColors.borderColor,
          width: 1,
          style: 1,
        },
      },
      width: chartContainerRef.current.clientWidth,
      height: 380,
    });

    chartRef.current = chart;

    // Add Area series using version 5 syntax
    const areaSeries = chart.addSeries(AreaSeries, {
      lineColor: themeColors.lineColor,
      topColor: themeColors.topColor,
      bottomColor: themeColors.bottomColor,
      lineWidth: 2,
      priceFormat: {
        type: 'price',
        precision: 2,
        minMove: 0.01,
      },
    });

    seriesRef.current = areaSeries;

    // Set chart data
    const seriesData = data.map((point) => ({
      time: point.time as UTCTimestamp,
      value: point.value,
    }));
    areaSeries.setData(seriesData);

    // Fit content
    chart.timeScale().fitContent();

    // Handle resize
    const handleResize = () => {
      if (chartContainerRef.current && chartRef.current) {
        chartRef.current.applyOptions({
          width: chartContainerRef.current.clientWidth,
        });
      }
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(chartContainerRef.current);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
    };
  }, [data, isProfit]);

  return (
    <div className="w-full relative rounded-xl border border-border-default bg-bg-surface overflow-hidden p-4 shadow-inner">
      <div className="flex justify-between items-center mb-3">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-accent-blue animate-pulse" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-text-primary">Portfolio Equity Curve</h4>
        </div>
        <div className="text-[10px] text-text-secondary bg-bg-elevated px-2 py-0.5 rounded-md border border-border-default">
          Scroll to zoom • Drag to navigate
        </div>
      </div>
      <div ref={chartContainerRef} className="w-full" style={{ height: '380px' }} />
    </div>
  );
}

export default EquityCurveChart;
