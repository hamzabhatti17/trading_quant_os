'use client';

import React from 'react';
import { cn } from '@/lib/utils';

export type MetricTone = 'neutral' | 'good' | 'bad' | 'info' | 'warning';

interface MetricCardProps {
  label: string;
  value: string;
  sublabel?: string;
  tone?: MetricTone;
  tooltip?: string;
  className?: string;
}

const toneStyles: Record<MetricTone, { value: string; ring: string; bg: string }> = {
  neutral: {
    value: 'text-text-primary',
    ring: 'border-border-default',
    bg: 'bg-bg-surface',
  },
  good: {
    value: 'text-accent-green',
    ring: 'border-accent-green/30',
    bg: 'bg-accent-green/5',
  },
  bad: {
    value: 'text-accent-orange',
    ring: 'border-accent-orange/30',
    bg: 'bg-accent-orange/5',
  },
  info: {
    value: 'text-accent-blue',
    ring: 'border-accent-blue/30',
    bg: 'bg-accent-blue/5',
  },
  warning: {
    value: 'text-accent-yellow',
    ring: 'border-accent-yellow/30',
    bg: 'bg-accent-yellow/5',
  },
};

export function MetricCard({
  label,
  value,
  sublabel,
  tone = 'neutral',
  tooltip,
  className,
}: MetricCardProps) {
  const styles = toneStyles[tone];
  return (
    <div
      className={cn(
        'p-4 rounded-xl border space-y-1.5 transition-colors',
        styles.ring,
        styles.bg,
        className
      )}
      title={tooltip}
    >
      <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block">
        {label}
      </span>
      <span className={cn('text-2xl font-bold tracking-tight font-mono block', styles.value)}>
        {value}
      </span>
      {sublabel && (
        <span className="text-[10px] text-text-secondary block">{sublabel}</span>
      )}
    </div>
  );
}
