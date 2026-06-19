import { create } from 'zustand';
import { Session } from '@quant-os/shared-types';

export interface SystemState {
  socketConnected: boolean;
  pendingSignalsCount: number;
  currentSession: Session | null;
  lastSignalTime: string | null;
  backtestProgress: Record<string, { percent: number; message: string }>;
  setSocketConnected: (v: boolean) => void;
  setPendingSignalsCount: (v: number) => void;
  incrementPendingSignals: () => void;
  setCurrentSession: (s: Session) => void;
  updateBacktestProgress: (jobId: string, percent: number, message: string) => void;
}

export const useSystemStore = create<SystemState>((set) => ({
  socketConnected: false,
  pendingSignalsCount: 0,
  currentSession: null,
  lastSignalTime: null,
  backtestProgress: {},

  setSocketConnected: (v) => set({ socketConnected: v }),
  setPendingSignalsCount: (v) => set({ pendingSignalsCount: v }),
  incrementPendingSignals: () =>
    set((state) => ({
      pendingSignalsCount: state.pendingSignalsCount + 1,
      lastSignalTime: new Date().toISOString(),
    })),
  setCurrentSession: (s) => set({ currentSession: s }),
  updateBacktestProgress: (jobId, percent, message) =>
    set((state) => ({
      backtestProgress: {
        ...state.backtestProgress,
        [jobId]: { percent, message },
      },
    })),
}));
