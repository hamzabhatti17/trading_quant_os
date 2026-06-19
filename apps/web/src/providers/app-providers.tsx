'use client';

import React from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '../lib/query-client';
import { SocketProvider } from './socket-provider';
import { PrefetchProvider } from './prefetch-provider';
import { AuthProvider } from './auth-provider';
import { Toaster } from 'sonner';

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <PrefetchProvider>
        <AuthProvider>
          <SocketProvider>
            {children}
            <Toaster position="bottom-right" theme="dark" closeButton richColors />
          </SocketProvider>
        </AuthProvider>
      </PrefetchProvider>
    </QueryClientProvider>
  );
}
