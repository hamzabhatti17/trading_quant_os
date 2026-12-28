'use client';

import React, { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuthStore } from '../stores/auth.store';
import { AccountResponse, apiRequest, refreshSession } from '../lib/api';
import { UserRole } from '@quant-os/shared-types';
import { Loader2 } from 'lucide-react';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, setAuth, clearAuth, isAuthenticated, isLoading, setLoading } = useAuthStore();
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    async function verifySession() {
      setLoading(true);
      try {
        if (useAuthStore.getState().accessToken) {
          // Renews an expired token by itself, so read the token again afterwards.
          const me = await apiRequest<AccountResponse>('/auth/me');
          const token = useAuthStore.getState().accessToken;
          if (token) {
            setAuth({ id: me.id, name: me.name, email: me.email, role: me.role as UserRole }, token);
          }
        } else if (!(await refreshSession())) {
          clearAuth();
        }
      } catch {
        // A refused session is already cleared. Anything else is a connection
        // problem, which must not sign the user out.
      } finally {
        setLoading(false);
        setIsReady(true);
      }
    }
    verifySession();
  }, [setAuth, clearAuth, setLoading]);

  useEffect(() => {
    if (!isReady) return;

    const isAuthPage = pathname === '/login' || pathname === '/signup';

    if (!isAuthenticated) {
      if (!isAuthPage) {
        router.replace('/login');
      }
    } else {
      // Authenticated user
      if (isAuthPage) {
        router.replace('/');
      } else {
        // Enforce RBAC
        const role = user?.role;
        const isViewer = role === 'viewer' || role === undefined;
        const isEditor = role === 'editor';

        // 1. Viewer trying to access strategies, backtesting, analytics, admin
        if (isViewer) {
          const restrictedPaths = ['/strategies', '/backtesting', '/analytics', '/admin'];
          const isRestricted = restrictedPaths.some(p => pathname.startsWith(p));
          if (isRestricted) {
            router.replace('/');
          }
        }

        // 2. Editor trying to access admin
        if (isEditor) {
          if (pathname.startsWith('/admin')) {
            router.replace('/');
          }
        }
      }
    }
  }, [isReady, isAuthenticated, user, pathname, router]);

  if (!isReady || isLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-bg-base select-none">
        <span className="text-accent-blue font-mono font-black text-3xl tracking-widest animate-pulse">
          QUANT OS
        </span>
        <Loader2 className="w-8 h-8 text-accent-blue animate-spin mt-6" />
      </div>
    );
  }

  // Prevent flash of protected content before redirect
  const isAuthPage = pathname === '/login' || pathname === '/signup';
  if (!isAuthenticated && !isAuthPage) return null;
  if (isAuthenticated && isAuthPage) return null;

  if (isAuthenticated && (user?.role === 'viewer' || user?.role === undefined)) {
    const restrictedPaths = ['/strategies', '/backtesting', '/analytics', '/admin'];
    if (restrictedPaths.some(p => pathname.startsWith(p))) return null;
  }
  if (isAuthenticated && user?.role === 'editor' && pathname.startsWith('/admin')) {
    return null;
  }

  return <>{children}</>;
}
