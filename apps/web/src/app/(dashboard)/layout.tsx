'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { 
  LayoutDashboard, 
  Layers, 
  Zap, 
  FlaskConical, 
  BarChart3,
  Users,
  ShieldOff,
  LogOut,
  Database,
  CandlestickChart,
  Newspaper,
  Settings,
  ShieldCheck,
  Sigma,
  ArrowLeftRight,
} from 'lucide-react';
import { useRole } from '@/hooks/use-role';
import { ApiError, get, post } from '@/lib/api';
import { useSystemStore } from '@/stores/system.store';
import { useAuthStore } from '@/stores/auth.store';
import { useDataCoverage } from '@/hooks/use-data-coverage';
import { PaginatedResponse, Strategy, StrategyStatus, Session } from '@quant-os/shared-types';
import { getMarketSession } from '@quant-os/shared-utils';
import { ErrorBoundary } from '@/components/error-boundary';

interface NavItem {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeKey?: 'strategies' | 'signals';
  orangeDot?: boolean;  // static indicator (e.g. missing data warning)
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const { isViewer, isAdmin } = useRole();
  const socketConnected = useSystemStore((state) => state.socketConnected);
  const pendingSignalsCount = useSystemStore((state) => state.pendingSignalsCount);
  const lastSignalTime = useSystemStore((state) => state.lastSignalTime);

  const clearAuth = useAuthStore((state) => state.clearAuth);

  // Orange dot on the Data nav item when a live (crypto) stream is overdue
  const { data: coverageData } = useDataCoverage();
  const hasMissingData = Object.values(coverageData?.coverage ?? {}).some((pairCov) =>
    Object.values(pairCov ?? {}).some((tf) => tf?.stale === true)
  );

  const handleLogout = async () => {
    try {
      await post('/auth/logout');
    } catch {
      // Ignore network errors on logout
    } finally {
      clearAuth();
    }
  };

  // UTC Time & Session state
  const [utcTime, setUtcTime] = useState<string>('');
  const [marketSession, setMarketSession] = useState<Session>(Session.off);
  const [lastSignalText, setLastSignalText] = useState<string>('No signals yet');

  // React Query fetch active strategies count
  const { data: strategies } = useQuery<PaginatedResponse<Strategy>, ApiError>({
    queryKey: ['strategies'],
    queryFn: () => get<PaginatedResponse<Strategy>>('/strategies'),
    refetchInterval: 30_000, // Sync strategy changes every 30s
  });

  const activeStrategiesCount = strategies?.items.filter(
    (s) => s.status === StrategyStatus.Active
  ).length || 0;

  // Handle ticking UTC time & Market Session
  useEffect(() => {
    const updateTimeAndSession = () => {
      const now = new Date();
      setMarketSession(getMarketSession(now));

      const hours = String(now.getUTCHours()).padStart(2, '0');
      const minutes = String(now.getUTCMinutes()).padStart(2, '0');
      const seconds = String(now.getUTCSeconds()).padStart(2, '0');
      setUtcTime(`${hours}:${minutes}:${seconds} UTC`);
    };

    updateTimeAndSession();
    const timer = setInterval(updateTimeAndSession, 1000);
    return () => clearInterval(timer);
  }, []);

  // Handle Signal Time Ago
  useEffect(() => {
    const updateSignalTimeAgo = () => {
      if (!lastSignalTime) {
        setLastSignalText('No signals');
        return;
      }
      const diffMs = new Date().getTime() - new Date(lastSignalTime).getTime();
      const diffMins = Math.floor(diffMs / 60_000);
      if (diffMins < 1) {
        setLastSignalText('Last signal: just now');
      } else {
        setLastSignalText(`Last signal: ${diffMins} min ago`);
      }
    };

    updateSignalTimeAgo();
    const interval = setInterval(updateSignalTimeAgo, 15_000);
    return () => clearInterval(interval);
  }, [lastSignalTime]);

  const navItems: NavItem[] = isViewer
    ? [
        { name: 'Overview', href: '/', icon: LayoutDashboard },
        { name: 'Signals', href: '/signals', icon: Zap, badgeKey: 'signals' },
      ]
    : [
        { name: 'Overview', href: '/', icon: LayoutDashboard },
        { name: 'Strategies', href: '/strategies', icon: Layers, badgeKey: 'strategies' },
        { name: 'Signals', href: '/signals', icon: Zap, badgeKey: 'signals' },
        { name: 'Charts', href: '/charts', icon: CandlestickChart },
        { name: 'News', href: '/news', icon: Newspaper },
        { name: 'Backtesting', href: '/backtesting', icon: FlaskConical },
        { name: 'Analytics', href: '/analytics', icon: BarChart3 },
        { name: 'Quant', href: '/quant', icon: Sigma },
        { name: 'Risk', href: '/risk', icon: ShieldCheck },
        { name: 'Testnet orders', href: '/orders', icon: ArrowLeftRight },
        { name: 'Data', href: '/data', icon: Database, orangeDot: hasMissingData },
        { name: 'System', href: '/system', icon: Settings },
        ...(isAdmin ? [{ name: 'User Management', href: '/admin/users', icon: Users } as NavItem] : []),
      ];

  const getPageTitle = (path: string) => {
    switch (path) {
      case '/':
        return 'Overview';
      case '/strategies':
        return 'Strategies';
      case '/signals':
        return 'Signals';
      case '/backtesting':
        return 'Backtesting';
      case '/analytics':
        return 'Analytics';
      case '/quant':
        return 'Quant';
      case '/risk':
        return 'Risk';
      case '/orders':
        return 'Testnet orders';
      case '/data':
        return 'Data Coverage';
      case '/system':
        return 'System Health';
      case '/admin/users':
        return 'User Management';
      default:
        return 'Quant OS';
    }
  };

  const getSessionDisplay = (s: Session) => {
    switch (s) {
      case Session.london:
        return 'London';
      case Session.new_york:
        return 'NY';
      case Session.asian:
        return 'Asian';
      case Session.overlap:
        return 'London/NY';
      case Session.off:
        return 'Off';
      default:
        return 'Off';
    }
  };

  return (
    <div className="min-h-screen flex bg-bg-base text-text-primary">
      {/* LEFT SIDEBAR (fixed, 240px wide) */}
      <aside className="w-[240px] fixed top-0 bottom-0 left-0 bg-bg-surface border-r border-border-default flex flex-col justify-between z-30 select-none">
        <div>
          {/* Logo & System status dot */}
          <div className="h-16 border-b border-border-default px-6 flex items-center justify-between">
            <span className="text-accent-blue font-mono font-extrabold text-xl tracking-wider">
              QUANT OS
            </span>
            <div className="flex items-center gap-1.5">
              <span 
                className={`w-2.5 h-2.5 rounded-full inline-block ${
                  socketConnected 
                    ? 'bg-accent-green pulse-success-dot shadow-[0_0_8px_rgba(63,185,80,0.5)]' 
                    : 'bg-accent-orange pulse-warning-dot shadow-[0_0_8px_rgba(227,179,65,0.5)]'
                }`}
              />
            </div>
          </div>

          {/* Navigation Links */}
          <nav className="p-4 space-y-1.5">
            {navItems.map((item) => {
              const isActive = pathname === item.href;
              const Icon = item.icon;
              
              let badgeCount = 0;
              if (item.badgeKey === 'strategies') {
                badgeCount = activeStrategiesCount;
              } else if (item.badgeKey === 'signals') {
                badgeCount = pendingSignalsCount;
              }

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center justify-between px-3 py-2.5 rounded-md transition-colors duration-150 ${
                    isActive
                      ? 'bg-accent-blue text-white font-medium shadow-sm'
                      : 'text-text-secondary hover:bg-bg-elevated hover:text-text-primary'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Icon className="w-4.5 h-4.5" />
                    <span className="text-sm">{item.name}</span>
                  </div>

                   {badgeCount > 0 && (
                    <span 
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                        isActive 
                          ? 'bg-white text-accent-blue' 
                          : 'bg-bg-elevated text-text-secondary border border-border-default'
                      }`}
                    >
                      {badgeCount}
                    </span>
                  )}

                  {/* Orange dot for Data nav item warning */}
                  {item.orangeDot && badgeCount === 0 && (
                    <span className="w-2 h-2 rounded-full bg-accent-orange shadow-[0_0_6px_rgba(227,179,65,0.6)] flex-shrink-0" />
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Sidebar Bottom Metadata */}
        <div className="p-4 border-t border-border-default bg-bg-base/40 text-xs space-y-2">
          {/* UTC Clock */}
          <div className="flex items-center justify-between">
            <span className="text-text-secondary">UTC Time:</span>
            <span className="font-mono text-text-primary font-medium tracking-tight">
              {utcTime || '--:--:--'}
            </span>
          </div>

          {/* Session Indicator */}
          <div className="flex items-center justify-between">
            <span className="text-text-secondary">Session:</span>
            <span 
              className={`font-semibold px-2 py-0.5 rounded text-[10px] uppercase tracking-wide ${
                marketSession === Session.off 
                  ? 'bg-bg-elevated text-text-secondary border border-border-default' 
                  : 'bg-accent-green/10 text-accent-green border border-accent-green/20'
              }`}
            >
              {getSessionDisplay(marketSession)}
            </span>
          </div>

          {/* Log Out Button */}
          <button
            onClick={handleLogout}
            className="w-full mt-2.5 flex items-center justify-center gap-2 px-3 py-2 border border-border-default rounded bg-bg-elevated hover:bg-bg-surface text-text-secondary hover:text-accent-orange transition-colors font-semibold"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Log Out</span>
          </button>
        </div>
      </aside>

      {/* TOP BAR & MAIN CONTENT AREA */}
      <div className="ml-[240px] flex flex-col flex-1 w-[calc(100vw-240px)]">
        {/* TOP BAR */}
        <header className="h-16 border-b border-border-default bg-bg-surface px-6 flex items-center justify-between sticky top-0 z-20 select-none">
          {/* Page Title */}
          <h1 className="text-lg font-bold tracking-tight text-text-primary">
            {getPageTitle(pathname)}
          </h1>

          {/* Right Status Panel */}
          <div className="flex items-center gap-6 text-xs text-text-secondary">
            {/* View Only badge for viewers */}
            {isViewer && (
              <div className="flex items-center gap-1.5 px-2 py-1 rounded border border-accent-orange/30 bg-accent-orange/10">
                <ShieldOff className="w-3 h-3 text-accent-orange" />
                <span className="text-[10px] font-bold text-accent-orange uppercase tracking-wide">View Only</span>
              </div>
            )}

            {/* Last Signal */}
            <div className="flex items-center gap-2">
              <Zap className="w-3.5 h-3.5 text-accent-blue" />
              <span>{lastSignalText}</span>
            </div>

            {/* Separator */}
            <div className="w-px h-4 bg-border-default" />

            {/* Connection Status Text */}
            <div className="flex items-center gap-2">
              <span className="font-medium">
                Connection: {socketConnected ? 'LIVE FEED ACTIVE' : 'RECONNECTING'}
              </span>
            </div>
          </div>
        </header>

        {/* MAIN CONTENT AREA */}
        <main className="p-6 flex-1 bg-bg-base">
          <ErrorBoundary>
            {children}
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
