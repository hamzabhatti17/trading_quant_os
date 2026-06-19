'use client';

import React from 'react';
import { Loader2, CheckCircle2, XCircle, Activity } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ProgressIndicatorProps {
  percent: number;
  message: string;
  status: 'running' | 'starting' | 'complete' | 'failed';
  pair?: string;
}

export function ProgressIndicator({ percent, message, status, pair }: ProgressIndicatorProps) {
  const safePct = Math.max(0, Math.min(100, Math.round(percent)));
  const isComplete = status === 'complete';
  const isFailed = status === 'failed';

  const barColor = isFailed
    ? 'bg-accent-orange'
    : isComplete
    ? 'bg-accent-green'
    : 'bg-accent-blue';

  const Icon = isFailed ? XCircle : isComplete ? CheckCircle2 : Loader2;

  return (
    <div className="p-4 rounded-xl border border-border-default bg-bg-surface space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Icon
            className={cn(
              'w-4 h-4',
              isFailed && 'text-accent-orange',
              isComplete && 'text-accent-green',
              !isFailed && !isComplete && 'text-accent-blue',
              status === 'running' && 'animate-spin'
            )}
          />
          <span className="text-xs font-bold text-text-primary uppercase tracking-wider">
            {isFailed ? 'Backtest Failed' : isComplete ? 'Backtest Complete' : 'Running Backtest'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {pair && (
            <span className="text-[10px] font-mono font-bold text-accent-blue bg-accent-blue/10 px-2 py-0.5 rounded">
              {pair}
            </span>
          )}
          <span className="text-xs font-mono font-bold text-text-primary">{safePct}%</span>
        </div>
      </div>

      <div className="w-full bg-bg-elevated rounded-full h-2 overflow-hidden border border-border-default/40">
        <div
          className={cn('h-full rounded-full transition-all duration-500', barColor)}
          style={{ width: `${safePct}%` }}
        />
      </div>

      <div className="flex items-center gap-1.5 text-[11px] text-text-secondary">
        <Activity className="w-3 h-3 flex-shrink-0" />
        <span className="truncate">{message || 'Preparing…'}</span>
      </div>
    </div>
  );
}
