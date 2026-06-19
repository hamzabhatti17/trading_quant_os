import AsyncStorage from '@react-native-async-storage/async-storage';
import { UserRole } from '@quant-os/shared-types';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

interface AuthState {
  // Only `user` is persisted to AsyncStorage — accessToken lives in memory only
  user: AuthUser | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;

  // Actions
  setAuth: (user: AuthUser, token: string) => void;
  clearAuth: () => void;
  setLoading: (v: boolean) => void;
}

// ─── Store ───────────────────────────────────────────────────────────────────

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      accessToken: null,
      isAuthenticated: false,
      isLoading: false,

      setAuth: (user, token) =>
        set({ user, accessToken: token, isAuthenticated: true, isLoading: false }),

      clearAuth: () =>
        set({ user: null, accessToken: null, isAuthenticated: false, isLoading: false }),

      setLoading: (v) => set({ isLoading: v }),
    }),
    {
      name: 'quant-os-auth',
      storage: createJSONStorage(() => AsyncStorage),
      // Security: persist only user — never the access token
      partialize: (state) => ({ user: state.user }),
    }
  )
);
