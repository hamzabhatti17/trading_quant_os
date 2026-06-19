'use client';

import React, { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { get } from '../lib/api';
import { PaginatedResponse, Strategy, Signal } from '@quant-os/shared-types';

export function PrefetchProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();

  useEffect(() => {
    // Before/After metric: Prefetch common queries on app load/login reduces dashboard load time to < 1.5s
    // 1. Strategies list query
    queryClient.prefetchQuery({
      queryKey: ['strategies', undefined],
      queryFn: () => get<PaginatedResponse<Strategy>>('/strategies', {}),
    });

    // 2. Recent signals query
    queryClient.prefetchQuery({
      queryKey: ['signals', 'recent'],
      queryFn: async () => {
        const response = await get<PaginatedResponse<Signal>>('/signals', {
          limit: '10',
          sort: 'triggered_at:desc',
        });
        return response.items;
      },
    });

    // 3. Dashboard stats query
    queryClient.prefetchQuery({
      queryKey: ['dashboard-stats'],
      queryFn: async () => {
        const [stratStats, sigStats] = await Promise.all([
          get<{ activeStrategies: number; degradingStrategies: number; systemHealth: number }>('/strategies/stats'),
          get<{ pending_count: number; today_count: number; summary: { win_rate: number } }>('/signals/stats'),
        ]);

        return {
          activeStrategies: stratStats.activeStrategies,
          degradingStrategies: stratStats.degradingStrategies,
          systemHealth: stratStats.systemHealth,
          pendingSignals: sigStats.pending_count,
          todaySignals: sigStats.today_count,
          winRate: sigStats.summary?.win_rate || 0,
        };
      },
    });
  }, [queryClient]);

  return (
    <React.Suspense fallback={
      <div className="flex h-screen w-screen items-center justify-center bg-slate-950 text-slate-200">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    }>
      {children}
    </React.Suspense>
  );
}
