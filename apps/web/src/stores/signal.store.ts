import { create } from 'zustand';
import { Signal } from '@quant-os/shared-types';

interface SignalState {
  signals: Signal[];
  addSignal: (signal: Signal) => void;
  setSignals: (signals: Signal[]) => void;
}

export const useSignalStore = create<SignalState>((set) => ({
  signals: [],
  addSignal: (signal) =>
    set((state) => {
      if (state.signals.some((s) => s.id === signal.id)) {
        return state;
      }
      return { signals: [signal, ...state.signals] };
    }),
  setSignals: (signals) => set({ signals }),
}));
