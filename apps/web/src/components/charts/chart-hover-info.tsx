'use client';

import { cn } from '@/lib/utils';

interface ChartHoverInfoCandle {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface ChartHoverInfoProps {
  candle: ChartHoverInfoCandle | null;
  className?: string;
}

function formatPrice(value: number): string {
  if (!Number.isFinite(value)) return '—';
  // Adaptive precision: small prices (like forex/crypto pairs) get more decimals
  const absVal = Math.abs(value);
  if (absVal >= 1000) return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (absVal >= 1) return value.toLocaleString(undefined, { maximumFractionDigits: 4 });
  return value.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

function formatVolume(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(2)}K`;
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export function ChartHoverInfo({ candle, className }: ChartHoverInfoProps) {
  if (!candle) {
    return null;
  }

  const isUp = candle.close >= candle.open;
  const tone = isUp ? 'text-[#3FB950]' : 'text-[#F78166]';

  return (
    <div
      className={cn(
        'pointer-events-none absolute top-3 left-3 z-10 flex flex-wrap items-center gap-x-3 gap-y-1',
        'rounded-md border border-[#30363D] bg-[#0D1117]/85 backdrop-blur-sm px-3 py-1.5',
        'text-[11px] font-mono tracking-tight',
        className
      )}
      role="status"
      aria-live="polite"
    >
      <span className="text-[#8B949E]">
        O: <span className={tone}>{formatPrice(candle.open)}</span>
      </span>
      <span className="text-[#8B949E]">
        H: <span className={tone}>{formatPrice(candle.high)}</span>
      </span>
      <span className="text-[#8B949E]">
        L: <span className={tone}>{formatPrice(candle.low)}</span>
      </span>
      <span className="text-[#8B949E]">
        C: <span className={tone}>{formatPrice(candle.close)}</span>
      </span>
      <span className="text-[#8B949E]">
        V: <span className="text-[#C9D1D9]">{formatVolume(candle.volume)}</span>
      </span>
    </div>
  );
}

export default ChartHoverInfo;
