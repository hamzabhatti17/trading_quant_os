import { Signal, ServerToClientEvents, SOCKET_EVENTS } from '@quant-os/shared-types';
import { useQueryClient } from '@tanstack/react-query';
import React, { createContext, useContext, useEffect, ReactNode } from 'react';

import { scheduleLocalNotification } from '../lib/notifications';
import { getSocket, useSocket } from '../lib/socket';
import { useAppStore } from '../stores/app.store';

// ─── Context ─────────────────────────────────────────────────────────────────

interface SocketContextValue {
  connected: boolean;
}

const SocketContext = createContext<SocketContextValue>({ connected: false });

export function useSocketContext(): SocketContextValue {
  return useContext(SocketContext);
}

// ─── Provider ────────────────────────────────────────────────────────────────

export function SocketProvider({ children }: { children: ReactNode }) {
  const { connected } = useSocket();
  const queryClient = useQueryClient();

  const setSocketConnected = useAppStore((s) => s.setSocketConnected);
  const incrementPending = useAppStore((s) => s.incrementPending);
  const addNotification = useAppStore((s) => s.addNotification);

  // Sync connection state to store
  useEffect(() => {
    setSocketConnected(connected);
  }, [connected, setSocketConnected]);

  // Subscribe to socket events
  useEffect(() => {
    const socket = getSocket();

    // ── signal:new ──────────────────────────────────────────────────────────
    const handleSignalNew: ServerToClientEvents['signal:new'] = (signal: Signal) => {
      incrementPending(signal.pair);

      addNotification({
        title: 'New Signal',
        body: `${signal.pair} ${signal.direction?.toUpperCase()} @ ${signal.entry_price} · RR ${signal.planned_rr?.toFixed(1)}`,
        type: 'signal_new',
      });

      // Trigger local push notification so user is alerted even if app is backgrounded
      void scheduleLocalNotification(
        `New Signal: ${signal.pair}`,
        `${signal.direction?.toUpperCase()} @ ${signal.entry_price} · RR ${signal.planned_rr?.toFixed(1)}`,
        { type: 'signal', signalId: signal.id },
        'signals'
      );

      queryClient.invalidateQueries({ queryKey: ['signals'] });
    };

    // ── signal:ai_analyzed ──────────────────────────────────────────────────
    const handleSignalAiAnalyzed: ServerToClientEvents['signal:ai_analyzed'] = (data) => {
      const confidence = data.ai_confidence != null ? Math.round(data.ai_confidence) : null;

      // Only notify for high-confidence signals (>70%)
      if (confidence !== null && confidence > 70) {
        addNotification({
          title: `AI Analysis: ${data.pair}`,
          body: `${confidence}% confidence · ${data.recommendation.toUpperCase()} — ${data.summary_short}`,
          type: 'signal_ai_analyzed',
        });
      }

      queryClient.invalidateQueries({ queryKey: ['signals'] });
    };

    // ── strategy:health_updated ─────────────────────────────────────────────
    const handleStrategyHealthUpdated: ServerToClientEvents['strategy:health_updated'] = (data) => {
      if (data.is_degrading) {
        addNotification({
          title: 'Strategy Degrading',
          body: `Health score dropped to ${Math.round(data.health_score * 100)}% — review recommended`,
          type: 'strategy_degrading',
        });

        void scheduleLocalNotification(
          'Strategy Degrading',
          `Health score: ${Math.round(data.health_score * 100)}% — review recommended`,
          { type: 'strategy', strategyId: data.id },
          'strategy'
        );
      }

      queryClient.invalidateQueries({ queryKey: ['strategies'] });
    };

    // ── strategy:status_changed ─────────────────────────────────────────────
    const handleStrategyStatusChanged: ServerToClientEvents['strategy:status_changed'] = (data) => {
      addNotification({
        title: 'Strategy Status Changed',
        body: `${data.old_status} → ${data.new_status}`,
        type: 'strategy_status_changed',
      });

      queryClient.invalidateQueries({ queryKey: ['strategies'] });
    };

    // ── signal:exit_analyzed ────────────────────────────────────────────────
    const handleSignalExitAnalyzed: ServerToClientEvents['signal:exit_analyzed'] = (data) => {
      addNotification({
        title: `Exit Analyzed: ${data.pair}`,
        body: `${data.exit_quality.charAt(0).toUpperCase() + data.exit_quality.slice(1)} — ${data.lesson}`,
        type: 'exit_analyzed',
      });

      queryClient.invalidateQueries({ queryKey: ['signals'] });
    };

    // Bind
    socket.on(SOCKET_EVENTS.signalNew, handleSignalNew);
    socket.on(SOCKET_EVENTS.signalAiAnalyzed, handleSignalAiAnalyzed);
    socket.on(SOCKET_EVENTS.strategyHealthUpdated, handleStrategyHealthUpdated);
    socket.on(SOCKET_EVENTS.strategyStatusChanged, handleStrategyStatusChanged);
    socket.on(SOCKET_EVENTS.signalExitAnalyzed, handleSignalExitAnalyzed);

    return () => {
      socket.off(SOCKET_EVENTS.signalNew, handleSignalNew);
      socket.off(SOCKET_EVENTS.signalAiAnalyzed, handleSignalAiAnalyzed);
      socket.off(SOCKET_EVENTS.strategyHealthUpdated, handleStrategyHealthUpdated);
      socket.off(SOCKET_EVENTS.strategyStatusChanged, handleStrategyStatusChanged);
      socket.off(SOCKET_EVENTS.signalExitAnalyzed, handleSignalExitAnalyzed);
    };
  }, [queryClient, incrementPending, addNotification]);

  return (
    <SocketContext.Provider value={{ connected }}>
      {children}
    </SocketContext.Provider>
  );
}
