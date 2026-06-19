import { create } from 'zustand';

// ─── Types ───────────────────────────────────────────────────────────────────

export type NotificationType =
  | 'signal_new'
  | 'signal_ai_analyzed'
  | 'strategy_degrading'
  | 'strategy_status_changed'
  | 'exit_analyzed'
  | 'info';

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  type: NotificationType;
  timestamp: string; // ISO string
  read: boolean;
}

// ─── State interface ─────────────────────────────────────────────────────────

interface AppState {
  // Connection
  socketConnected: boolean;

  // Signals
  pendingSignalsCount: number;
  lastSignalPair: string | null;

  // Notifications
  notifications: AppNotification[];

  // ── Actions ──────────────────────────────────────────────────────────────

  // Connection
  setSocketConnected: (connected: boolean) => void;

  // Signals
  setPendingSignalsCount: (count: number) => void;
  incrementPending: (pair?: string) => void;

  // Notifications
  addNotification: (notification: Omit<AppNotification, 'id' | 'timestamp' | 'read'>) => void;
  markRead: (id: string) => void;
  markAllRead: () => void;
  clearNotifications: () => void;
}

// ─── Store ───────────────────────────────────────────────────────────────────

export const useAppStore = create<AppState>((set) => ({
  socketConnected: false,
  pendingSignalsCount: 0,
  lastSignalPair: null,
  notifications: [],

  setSocketConnected: (connected) => set({ socketConnected: connected }),

  setPendingSignalsCount: (count) => set({ pendingSignalsCount: count }),

  incrementPending: (pair) =>
    set((state) => ({
      pendingSignalsCount: state.pendingSignalsCount + 1,
      lastSignalPair: pair ?? state.lastSignalPair,
    })),

  addNotification: (notification) =>
    set((state) => ({
      notifications: [
        {
          ...notification,
          id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          timestamp: new Date().toISOString(),
          read: false,
        },
        ...state.notifications,
      ].slice(0, 100), // cap at 100 notifications
    })),

  markRead: (id) =>
    set((state) => ({
      notifications: state.notifications.map((n) =>
        n.id === id ? { ...n, read: true } : n
      ),
    })),

  markAllRead: () =>
    set((state) => ({
      notifications: state.notifications.map((n) => ({ ...n, read: true })),
    })),

  clearNotifications: () => set({ notifications: [] }),
}));

// ─── Selectors ───────────────────────────────────────────────────────────────

export const selectUnreadCount = (state: AppState) =>
  state.notifications.filter((n) => !n.read).length;
