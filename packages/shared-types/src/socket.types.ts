import { Signal } from './signal.types';
import { StrategyStatus } from './strategy.types';

export interface ServerToClientEvents {
  'signal:new': (signal: Signal) => void;
  'signal:updated': (data: Partial<Signal> & { id: string }) => void;
  'signal:expired': (data: { id: string; pair: string; strategy_id: string }) => void;
  'signal:ai_analyzed': (data: {
    id: string;
    pair: string;
    ai_confidence: number | null;
    recommendation: string;
    summary_short: string;
  }) => void;
  'signal:exit_analyzed': (data: {
    id: string;
    pair: string;
    exit_quality: 'excellent' | 'good' | 'neutral' | 'poor' | 'mistake';
    lesson: string;
  }) => void;
  'strategy:health_updated': (data: { id: string; health_score: number; is_degrading: boolean }) => void;
  'strategy:status_changed': (data: { id: string; old_status: StrategyStatus; new_status: StrategyStatus }) => void;
  'backtest:progress': (data: { job_id: string; percent: number; message: string }) => void;
  'backtest:complete': (data: { job_id: string }) => void;
  'backtest:failed': (data: { job_id: string; error: string }) => void;
  'insights:updated': (data: { strategyId: string; count: number; severities: string[] }) => void;
  'draft:generated': (data: { draftId: string; name: string }) => void;
}

export const SOCKET_EVENTS = {
  signalNew: 'signal:new',
  signalUpdated: 'signal:updated',
  signalExpired: 'signal:expired',
  signalAiAnalyzed: 'signal:ai_analyzed',
  signalExitAnalyzed: 'signal:exit_analyzed',
  strategyHealthUpdated: 'strategy:health_updated',
  strategyStatusChanged: 'strategy:status_changed',
  backtestProgress: 'backtest:progress',
  backtestComplete: 'backtest:complete',
  backtestFailed: 'backtest:failed',
  insightsUpdated: 'insights:updated',
  draftGenerated: 'draft:generated',
} as const satisfies Record<string, keyof ServerToClientEvents>;
