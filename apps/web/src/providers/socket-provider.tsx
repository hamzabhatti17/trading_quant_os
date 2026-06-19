'use client';

import React, { createContext, useContext, useEffect, ReactNode } from 'react';

import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { Signal, ServerToClientEvents, SOCKET_EVENTS, SignalType } from '@quant-os/shared-types';
import { formatRR } from '@quant-os/shared-utils';

import { socket, useSocket } from '../lib/socket';
import { useSystemStore } from '../stores/system.store';
import { useSignalStore } from '../stores/signal.store';

interface SocketContextType {
  connected: boolean;
}

const SocketContext = createContext<SocketContextType>({ connected: false });

export const useSocketContext = (): SocketContextType => useContext(SocketContext);

export function SocketProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const { connected } = useSocket();
  const setSocketConnected = useSystemStore((state) => state.setSocketConnected);
  const addSignal = useSignalStore((state) => state.addSignal);
  const incrementPendingSignals = useSystemStore((state) => state.incrementPendingSignals);
  const updateBacktestProgress = useSystemStore((state) => state.updateBacktestProgress);
  const queryClient = useQueryClient();

  // Sync connection state to Zustand store
  useEffect(() => {
    setSocketConnected(connected);
  }, [connected, setSocketConnected]);

  // Subscribe to real-time events
  useEffect(() => {
    const handleSignalNew: ServerToClientEvents['signal:new'] = (signal: Signal) => {
      addSignal(signal);
      incrementPendingSignals();
      // Differentiate paper vs live toasts — paper uses info (blue),
      // live/backtest use success (green). With sonner's richColors,
      // info renders blue, success renders green.
      const rrLabel = formatRR(signal.planned_rr);
      const dirLabel = signal.direction?.toUpperCase() ?? '';
      const desc = `${rrLabel} · ${dirLabel} @ ${signal.entry_price}`;
      if (signal.type === SignalType.paper) {
        toast.info(`Paper Signal: ${signal.pair}`, { description: desc });
      } else if (signal.type === SignalType.live) {
        toast.success(`Signal: ${signal.pair}`, { description: desc });
      } else {
        // backtest — neutral info toast
        toast.info(`Backtest Signal: ${signal.pair}`, { description: desc });
      }
      queryClient.invalidateQueries({ queryKey: ['signals'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
    };

    const handleSignalUpdated: ServerToClientEvents['signal:updated'] = (_data) => {
      void queryClient.invalidateQueries({ queryKey: ['signals'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
    };

    const handleSignalExpired: ServerToClientEvents['signal:expired'] = (data) => {
      void queryClient.invalidateQueries({ queryKey: ['signals'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      toast.warning('Signal expired', { description: `Signal for ${data.pair} has expired.` });
    };

    const handleStrategyHealthUpdated: ServerToClientEvents['strategy:health_updated'] = (_data) => {
      void queryClient.invalidateQueries({ queryKey: ['strategies'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
    };

    const handleStrategyStatusChanged: ServerToClientEvents['strategy:status_changed'] = (data) => {
      void queryClient.invalidateQueries({ queryKey: ['strategies'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      toast.info('Strategy Status Changed', {
        description: `Strategy status changed from ${data.old_status} to ${data.new_status}`,
      });
    };

    const handleBacktestProgress: ServerToClientEvents['backtest:progress'] = (data) => {
      updateBacktestProgress(data.job_id, data.percent, data.message);
    };

    const handleSignalAiAnalyzed: ServerToClientEvents['signal:ai_analyzed'] = (data) => {
      const confidenceLabel =
        data.ai_confidence !== null && data.ai_confidence !== undefined
          ? `${Math.round(data.ai_confidence)}% confidence`
          : 'analysis unavailable';
      toast.info(`AI Analysis: ${data.pair}`, {
        description: `${confidenceLabel} · ${data.recommendation.toUpperCase()}`,
      });
      void queryClient.invalidateQueries({ queryKey: ['signals'] });
    };

    const handleSignalExitAnalyzed: ServerToClientEvents['signal:exit_analyzed'] = (data) => {
      const qualityEmoji: Record<string, string> = {
        excellent: '🟢',
        good: '🟢',
        neutral: '🟡',
        poor: '🟠',
        mistake: '🔴',
      };
      const emoji = qualityEmoji[data.exit_quality] ?? '⚪';
      toast.info(`Exit Analysis: ${data.pair}`, {
        description: `${emoji} ${data.exit_quality.charAt(0).toUpperCase() + data.exit_quality.slice(1)} — ${data.lesson}`,
      });
      void queryClient.invalidateQueries({ queryKey: ['signals'] });
    };

    const handleInsightsUpdated: ServerToClientEvents['insights:updated'] = (data) => {
      if (data.count > 0) {
        const hasCritical = data.severities.includes('critical');
        const hasWarning = data.severities.includes('warning');
        const label = hasCritical ? '🔴 Critical' : hasWarning ? '🟠 Warning' : '🟢';
        toast.info(`${label} AI Insights Updated`, {
          description: `${data.count} new insight${data.count !== 1 ? 's' : ''} generated for strategy`,
        });
      }
      void queryClient.invalidateQueries({ queryKey: ['strategies', data.strategyId, 'insights'] });
      void queryClient.invalidateQueries({ queryKey: ['insights-summary'] });
    };

    // Bind event listeners
    socket.on(SOCKET_EVENTS.signalNew, handleSignalNew);
    socket.on(SOCKET_EVENTS.signalUpdated, handleSignalUpdated);
    socket.on(SOCKET_EVENTS.signalExpired, handleSignalExpired);
    socket.on(SOCKET_EVENTS.strategyHealthUpdated, handleStrategyHealthUpdated);
    socket.on(SOCKET_EVENTS.strategyStatusChanged, handleStrategyStatusChanged);
    socket.on(SOCKET_EVENTS.backtestProgress, handleBacktestProgress);
    socket.on(SOCKET_EVENTS.signalAiAnalyzed, handleSignalAiAnalyzed);
    socket.on(SOCKET_EVENTS.signalExitAnalyzed, handleSignalExitAnalyzed);
    socket.on(SOCKET_EVENTS.insightsUpdated, handleInsightsUpdated);

    return () => {
      socket.off(SOCKET_EVENTS.signalNew, handleSignalNew);
      socket.off(SOCKET_EVENTS.signalUpdated, handleSignalUpdated);
      socket.off(SOCKET_EVENTS.signalExpired, handleSignalExpired);
      socket.off(SOCKET_EVENTS.strategyHealthUpdated, handleStrategyHealthUpdated);
      socket.off(SOCKET_EVENTS.strategyStatusChanged, handleStrategyStatusChanged);
      socket.off(SOCKET_EVENTS.backtestProgress, handleBacktestProgress);
      socket.off(SOCKET_EVENTS.signalAiAnalyzed, handleSignalAiAnalyzed);
      socket.off(SOCKET_EVENTS.signalExitAnalyzed, handleSignalExitAnalyzed);
      socket.off(SOCKET_EVENTS.insightsUpdated, handleInsightsUpdated);
    };
  }, [addSignal, incrementPendingSignals, updateBacktestProgress, queryClient]);

  return (
    <SocketContext.Provider value={{ connected }}>
      {children}
    </SocketContext.Provider>
  );
}
