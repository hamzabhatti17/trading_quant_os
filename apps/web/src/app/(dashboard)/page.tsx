'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { 
  AlertTriangle, 
  Activity, 
  Clock, 
  ArrowUpRight, 
  Zap, 
  AlertCircle, 
  ArrowRight,
  ShieldAlert,
  Play,
  Layers,
  Brain,
  FlaskConical,
  Power,
} from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { getMarketSession, getSessionLabel, minutesUntilSession, formatPercent, formatRR } from '@quant-os/shared-utils';
import { StrategyStatus, SignalStatus, Session } from '@quant-os/shared-types';
import { UserRole } from '@quant-os/shared-types';

import { useDashboardStats } from '@/hooks/use-dashboard-stats';
import { useRecentSignals } from '@/hooks/use-recent-signals';
import { useStrategyHealthList } from '@/hooks/use-strategy-health-list';
import { useAllStrategiesInsightsSummary } from '@/hooks/use-ai-insights';
import { useRole } from '@/hooks/use-role';
import { usePaperTradingStatus } from '@/hooks/use-paper-trading-status';
import { useStartPaperTrading, useStopPaperTrading } from '@/hooks/use-paper-trading-controls';
import { ProtectedAction } from '@/components/protected-action';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

export default function OverviewPage() {
  const router = useRouter();
  const [currentTime, setCurrentTime] = useState<Date | null>(null);
  const [confirmPaperAction, setConfirmPaperAction] = useState<null | 'start' | 'stop'>(null);
  const { isViewer } = useRole();

  // Sync tick for live market session and clock
  useEffect(() => {
    setCurrentTime(new Date());
    const interval = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  // Fetch React Query hooks
  const { 
    data: stats, 
    isLoading: isStatsLoading, 
    isError: isStatsError, 
    refetch: refetchStats 
  } = useDashboardStats();

  const { 
    data: recentSignals, 
    isLoading: isSignalsLoading, 
    isError: isSignalsError, 
    refetch: refetchSignals 
  } = useRecentSignals();

  const { 
    data: strategies, 
    isLoading: isStrategiesLoading, 
    isError: isStrategiesError, 
    refetch: refetchStrategies 
  } = useStrategyHealthList();

  // Collect strategy IDs for insights summary
  const strategyIds = strategies?.map((s) => s.id) ?? [];
  const { data: insightsSummary } = useAllStrategiesInsightsSummary(strategyIds);

  // Filter strategies currently in Forward Testing for the readiness card
  const forwardTestingStrategies =
    strategies?.filter((s) => s.status === StrategyStatus.ForwardTesting) ?? [];

  // Paper trading status widget (polls every 10s, same hook as strategy detail)
  const { data: paperStatus, isLoading: isPaperStatusLoading } = usePaperTradingStatus();
  const startPaper = useStartPaperTrading();
  const stopPaper = useStopPaperTrading();

  const handleConfirmPaperAction = async () => {
    if (!confirmPaperAction) return;
    try {
      if (confirmPaperAction === 'start') {
        await startPaper.mutateAsync();
        toast.success('Paper trading started');
      } else {
        await stopPaper.mutateAsync();
        toast.success('Paper trading stopped');
      }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'Paper trading action failed';
      toast.error('Action failed', { description: message });
    } finally {
      setConfirmPaperAction(null);
    }
  };

  // Next Session Calculation
  const getSessionDetails = () => {
    if (!currentTime) return { current: 'Loading...', label: 'Off', next: 'Asian', countdown: '--h --m' };

    const current = getMarketSession(currentTime);
    const label = getSessionLabel(current);

    let next: Session;
    switch (current) {
      case Session.asian:
        next = Session.london;
        break;
      case Session.london:
        next = Session.overlap;
        break;
      case Session.overlap:
        next = Session.new_york;
        break;
      case Session.new_york:
        next = Session.off;
        break;
      case Session.off:
      default:
        next = Session.asian;
        break;
    }

    const mins = minutesUntilSession(next, currentTime);
    const hrs = Math.floor(mins / 60);
    const remainingMins = mins % 60;
    const countdown = hrs > 0 ? `${hrs}h ${remainingMins}m` : `${remainingMins}m`;

    return {
      current,
      label,
      next: getSessionLabel(next).replace(' Session', ''),
      countdown,
    };
  };

  const sessionDetails = getSessionDetails();

  // Badge styler for Strategy Status
  const getStrategyStatusBadge = (status: StrategyStatus) => {
    if (status === StrategyStatus.Active || status === StrategyStatus.LiveApproved) {
      return (
        <Badge className="bg-accent-green/10 text-accent-green border-accent-green/20 font-medium">
          Active
        </Badge>
      );
    }
    if (status === StrategyStatus.Degrading) {
      return (
        <Badge className="bg-accent-orange/10 text-accent-orange border-accent-orange/20 font-medium">
          Degrading
        </Badge>
      );
    }
    if (status === StrategyStatus.ForwardTesting || status === StrategyStatus.HistoricalPassed) {
      return (
        <Badge className="bg-accent-blue/10 text-accent-blue border-accent-blue/20 font-medium">
          Forward Testing
        </Badge>
      );
    }
    if (status === StrategyStatus.UnderReview) {
      return (
        <Badge className="bg-accent-yellow/10 text-accent-yellow border-accent-yellow/20 font-medium">
          Under Review
        </Badge>
      );
    }
    return (
      <Badge className="bg-zinc-800 text-zinc-400 border-zinc-700 font-medium">
        {status}
      </Badge>
    );
  };

  // Badge styler for Signal Status
  const getSignalStatusBadge = (status: SignalStatus) => {
    if (status === SignalStatus.ClosedWin) {
      return (
        <Badge className="bg-accent-green/10 text-accent-green border-accent-green/20 font-medium text-[10px] px-1.5 py-0.5">
          WIN
        </Badge>
      );
    }
    if (status === SignalStatus.ClosedLoss) {
      return (
        <Badge className="bg-rose-500/10 text-rose-400 border-rose-500/20 font-medium text-[10px] px-1.5 py-0.5">
          LOSS
        </Badge>
      );
    }
    if (status === SignalStatus.ClosedEarlyExit) {
      return (
        <Badge className="bg-accent-orange/10 text-accent-orange border-accent-orange/20 font-medium text-[10px] px-1.5 py-0.5">
          EARLY EXIT
        </Badge>
      );
    }
    if (status === SignalStatus.ClosedBreakeven) {
      return (
        <Badge className="bg-zinc-700 text-zinc-300 border-zinc-600 font-medium text-[10px] px-1.5 py-0.5">
          BE
        </Badge>
      );
    }
    if (status === SignalStatus.PendingReview || status === SignalStatus.Generated || status === SignalStatus.AIAnalyzed) {
      return (
        <Badge className="bg-accent-yellow/10 text-accent-yellow border-accent-yellow/20 font-medium text-[10px] px-1.5 py-0.5">
          PENDING
        </Badge>
      );
    }
    if (status === SignalStatus.Approved) {
      return (
        <Badge className="bg-accent-blue/10 text-accent-blue border-accent-blue/20 font-medium text-[10px] px-1.5 py-0.5">
          APPROVED
        </Badge>
      );
    }
    return (
      <Badge className="bg-zinc-800 text-zinc-400 border-zinc-700 font-medium text-[10px] px-1.5 py-0.5">
        {status.toUpperCase()}
      </Badge>
    );
  };

  // Helper for UTC clock display
  const getUtcClock = () => {
    if (!currentTime) return '--:--:-- UTC';
    const hours = String(currentTime.getUTCHours()).padStart(2, '0');
    const minutes = String(currentTime.getUTCMinutes()).padStart(2, '0');
    const seconds = String(currentTime.getUTCSeconds()).padStart(2, '0');
    return `${hours}:${minutes}:${seconds} UTC`;
  };

  return (
    <div className="flex flex-col gap-6">
      
      {/* ROW 1: METRICS GRID */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        
        {/* Card 1: Active Strategies */}
        <Card className="bg-bg-surface border-border-default hover:bg-bg-surface/90 transition duration-200">
          <CardContent className="p-6 flex flex-col justify-between h-full min-h-[120px]">
            {isStatsLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-8 w-16" />
                <Skeleton className="h-3 w-32" />
              </div>
            ) : isStatsError ? (
              <div className="flex flex-col items-center justify-center h-full text-center gap-1.5">
                <ShieldAlert className="w-5 h-5 text-accent-orange" />
                <span className="text-xs text-text-secondary">Stats Failed</span>
                <Button size="sm" variant="ghost" className="h-6 text-[10px] text-accent-blue" onClick={() => refetchStats()}>Retry</Button>
              </div>
            ) : (
              <>
                <span className="text-xs font-semibold text-text-secondary uppercase tracking-wider">Active Strategies</span>
                <span className={`text-3xl font-extrabold tracking-tight mt-1.5 ${stats!.activeStrategies > 0 ? 'text-accent-green' : 'text-text-primary'}`}>
                  {stats!.activeStrategies}
                </span>
                <span className="text-xs mt-2 min-h-[16px]">
                  {stats!.degradingStrategies > 0 ? (
                    <span className="text-accent-orange font-medium flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      {stats!.degradingStrategies} degrading
                    </span>
                  ) : (
                    <span className="text-text-secondary">All running optimally</span>
                  )}
                </span>
              </>
            )}
          </CardContent>
        </Card>

        {/* Card 2: Pending Signals */}
        <Card className="bg-bg-surface border-border-default hover:bg-bg-surface/90 transition duration-200">
          <CardContent className="p-6 flex flex-col justify-between h-full min-h-[120px]">
            {isStatsLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-8 w-16" />
                <Skeleton className="h-3 w-32" />
              </div>
            ) : isStatsError ? (
              <div className="flex flex-col items-center justify-center h-full text-center gap-1.5">
                <ShieldAlert className="w-5 h-5 text-accent-orange" />
                <span className="text-xs text-text-secondary">Stats Failed</span>
                <Button size="sm" variant="ghost" className="h-6 text-[10px] text-accent-blue" onClick={() => refetchStats()}>Retry</Button>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-text-secondary uppercase tracking-wider">Pending Signals</span>
                  {stats!.pendingSignals > 0 && (
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-accent-orange opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-accent-orange"></span>
                    </span>
                  )}
                </div>
                <span className={`text-3xl font-extrabold tracking-tight mt-1.5 ${stats!.pendingSignals > 0 ? 'text-accent-orange font-bold' : 'text-text-primary'}`}>
                  {stats!.pendingSignals}
                </span>
                <span className="text-xs text-text-secondary mt-2 min-h-[16px]">
                  Awaiting Review
                </span>
              </>
            )}
          </CardContent>
        </Card>

        {/* Card 3: Today's Signals */}
        <Card className="bg-bg-surface border-border-default hover:bg-bg-surface/90 transition duration-200">
          <CardContent className="p-6 flex flex-col justify-between h-full min-h-[120px]">
            {isStatsLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-8 w-16" />
                <Skeleton className="h-3 w-32" />
              </div>
            ) : isStatsError ? (
              <div className="flex flex-col items-center justify-center h-full text-center gap-1.5">
                <ShieldAlert className="w-5 h-5 text-accent-orange" />
                <span className="text-xs text-text-secondary">Stats Failed</span>
                <Button size="sm" variant="ghost" className="h-6 text-[10px] text-accent-blue" onClick={() => refetchStats()}>Retry</Button>
              </div>
            ) : (
              <>
                <span className="text-xs font-semibold text-text-secondary uppercase tracking-wider">Today&apos;s Signals</span>
                <span className="text-3xl font-extrabold tracking-tight mt-1.5 text-text-primary">
                  {stats!.todaySignals}
                </span>
                <span className="text-xs text-text-secondary mt-2 min-h-[16px]">
                  {stats!.winRate > 0 ? (
                    <span>System Win Rate: <strong className="text-accent-green">{formatPercent(stats!.winRate)}</strong></span>
                  ) : (
                    <span>Generated Today</span>
                  )}
                </span>
              </>
            )}
          </CardContent>
        </Card>

        {/* Card 4: System Health */}
        <Card className="bg-bg-surface border-border-default hover:bg-bg-surface/90 transition duration-200">
          <CardContent className="p-6 flex items-center justify-between h-full min-h-[120px]">
            {isStatsLoading ? (
              <div className="space-y-2 w-full">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-8 w-16" />
              </div>
            ) : isStatsError ? (
              <div className="flex flex-col items-center justify-center w-full text-center gap-1.5">
                <ShieldAlert className="w-5 h-5 text-accent-orange" />
                <span className="text-xs text-text-secondary">Stats Failed</span>
                <Button size="sm" variant="ghost" className="h-6 text-[10px] text-accent-blue" onClick={() => refetchStats()}>Retry</Button>
              </div>
            ) : (
              <>
                <div className="flex flex-col justify-between">
                  <span className="text-xs font-semibold text-text-secondary uppercase tracking-wider">System Health</span>
                  <span className={`text-3xl font-extrabold tracking-tight mt-1.5 ${
                    stats!.systemHealth > 70 ? 'text-accent-green' : stats!.systemHealth >= 50 ? 'text-accent-yellow' : 'text-accent-orange'
                  }`}>
                    {stats!.systemHealth}%
                  </span>
                  <span className="text-xs text-text-secondary mt-2">Active Strategies</span>
                </div>
                {/* SVG circular indicator */}
                <div className="relative flex items-center justify-center">
                  <svg className="w-14 h-14 transform -rotate-90">
                    <circle
                      cx="28"
                      cy="28"
                      r="22"
                      className="stroke-bg-elevated"
                      strokeWidth="4"
                      fill="transparent"
                    />
                    <circle
                      cx="28"
                      cy="28"
                      r="22"
                      className={`transition-all duration-700 ease-in-out ${
                        stats!.systemHealth > 70 
                          ? 'stroke-accent-green' 
                          : stats!.systemHealth >= 50 
                            ? 'stroke-accent-yellow' 
                            : 'stroke-accent-orange'
                      }`}
                      strokeWidth="4"
                      fill="transparent"
                      strokeDasharray={2 * Math.PI * 22}
                      strokeDashoffset={2 * Math.PI * 22 - (stats!.systemHealth / 100) * (2 * Math.PI * 22)}
                    />
                  </svg>
                  <Activity className={`absolute w-5 h-5 ${
                    stats!.systemHealth > 70 
                      ? 'text-accent-green' 
                      : stats!.systemHealth >= 50 
                        ? 'text-accent-yellow' 
                        : 'text-accent-orange'
                  }`} />
                </div>
              </>
            )}
          </CardContent>
        </Card>

      </div>

      {/* AI INSIGHTS SUMMARY BANNER */}
      {insightsSummary && (insightsSummary.critical > 0 || insightsSummary.warning > 0) && (
        <Card className="bg-bg-surface border-border-default">
          <CardContent className="p-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="flex items-start gap-3">
                <Brain className="w-5 h-5 text-accent-blue flex-shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <span className="text-sm font-bold text-text-primary">AI Insights Summary</span>
                  <div className="flex flex-wrap gap-3 text-xs text-text-secondary">
                    {insightsSummary.critical > 0 && (
                      <span className="flex items-center gap-1 text-rose-400 font-semibold">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500 inline-block" />
                        {insightsSummary.critical} critical
                      </span>
                    )}
                    {insightsSummary.warning > 0 && (
                      <span className="flex items-center gap-1 text-accent-orange font-semibold">
                        <span className="w-1.5 h-1.5 rounded-full bg-accent-orange inline-block" />
                        {insightsSummary.warning} warnings
                      </span>
                    )}
                    <span className="text-text-secondary">{insightsSummary.total} total unread insights</span>
                  </div>
                  {insightsSummary.critical > 0 && (
                    <p className="text-xs font-semibold text-rose-400 flex items-center gap-1 mt-1">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Action needed — {insightsSummary.critical} critical insight{insightsSummary.critical !== 1 ? 's' : ''} across your strategies
                    </p>
                  )}
                </div>
              </div>
              {insightsSummary.criticalStrategyIds.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {insightsSummary.criticalStrategyIds.slice(0, 3).map((sid) => {
                    const strat = strategies?.find((s) => s.id === sid);
                    return strat ? (
                      <Button
                        key={sid}
                        size="sm"
                        variant="outline"
                        className="border-rose-500/30 text-rose-400 hover:bg-rose-500/10 text-xs font-semibold flex items-center gap-1"
                        onClick={() => router.push(`/strategies/${sid}?tab=insights`)}
                      >
                        <AlertTriangle className="w-3 h-3" />
                        {strat.name}
                      </Button>
                    ) : null;
                  })}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* FORWARD TESTING CARD */}
      {forwardTestingStrategies.length > 0 && (
        <Card className="bg-bg-surface border-border-default">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-bold tracking-tight text-text-primary flex items-center gap-2">
                  <FlaskConical className="w-4 h-4 text-purple-400" />
                  Forward Testing
                </CardTitle>
                <CardDescription className="text-xs text-text-secondary">
                  {forwardTestingStrategies.length} strateg{forwardTestingStrategies.length === 1 ? 'y' : 'ies'} collecting paper-trade data
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {forwardTestingStrategies.slice(0, 4).map((strat) => {
                const days = Math.max(
                  0,
                  Math.floor((Date.now() - new Date(strat.created_at).getTime()) / 86_400_000)
                );
                const pct = Math.min(100, Math.round((days / 30) * 100));
                return (
                  <div
                    key={strat.id}
                    className="p-4 rounded-xl bg-bg-elevated border border-border-default space-y-2.5 cursor-pointer hover:border-purple-500/40 transition-colors"
                    onClick={() => router.push(`/strategies/${strat.id}?tab=forward-test`)}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm text-text-primary truncate">
                        {strat.name}
                      </span>
                      <span className="text-[10px] text-purple-400 font-mono font-bold">
                        v{strat.version}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-text-secondary">{days} of 30 days elapsed</span>
                      <span className="text-text-secondary font-mono">{pct}%</span>
                    </div>
                    <div className="w-full bg-bg-base rounded-full h-1.5 overflow-hidden">
                      <div
                        className={`h-1.5 rounded-full transition-all duration-500 ${
                          days >= 30 ? 'bg-accent-green' : 'bg-purple-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[10px] text-text-secondary italic">
                        Created {formatDistanceToNow(new Date(strat.created_at), { addSuffix: true })}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[10px] font-bold text-accent-blue hover:bg-accent-blue/10"
                        onClick={(e) => {
                          e.stopPropagation();
                          router.push(`/strategies/${strat.id}?tab=forward-test`);
                        }}
                      >
                        Review <ArrowRight className="w-3 h-3 ml-1" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ROW 2: TWO COLUMNS (60% / 40%) */}
      <div className="grid grid-cols-1 lg:grid-cols-10 gap-6">

        {/* LEFT COLUMN: STRATEGY HEALTH TABLE (60%) */}
        <div className="lg:col-span-6 flex flex-col">
          <Card className="bg-bg-surface border-border-default flex-1 flex flex-col justify-between">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base font-bold tracking-tight text-text-primary">Strategy Health</CardTitle>
                  <CardDescription className="text-xs text-text-secondary">Strategies sorted by worst performing first (ascending score)</CardDescription>
                </div>
                <Button size="sm" variant="outline" className="border-border-default hover:bg-bg-elevated text-xs font-semibold" onClick={() => router.push('/strategies')}>
                  View All Strategies
                </Button>
              </div>
            </CardHeader>
            <CardContent className="pt-2 flex-1 flex flex-col justify-between">
              {isStrategiesLoading ? (
                <div className="space-y-4 py-4">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : isStrategiesError ? (
                <div className="flex flex-col items-center justify-center py-16 text-center gap-3">
                  <AlertCircle className="w-10 h-10 text-accent-orange" />
                  <div className="space-y-1">
                    <h3 className="font-bold text-text-primary">Failed to load strategies</h3>
                    <p className="text-xs text-text-secondary">There was an error communicating with the API.</p>
                  </div>
                  <Button size="sm" className="bg-accent-blue text-white hover:bg-accent-blue/90" onClick={() => refetchStrategies()}>Retry</Button>
                </div>
              ) : strategies!.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center gap-4">
                  <Layers className="w-12 h-12 text-text-secondary opacity-50" />
                  <div className="space-y-1">
                    <h3 className="font-bold text-text-primary">No Active Strategies</h3>
                    <p className="text-xs text-text-secondary">Create your first strategy to start generating signals.</p>
                  </div>
                  <ProtectedAction roles={[UserRole.Admin, UserRole.Editor]}>
                    <Button size="sm" className="bg-accent-blue text-white hover:bg-accent-blue/90" onClick={() => router.push('/strategies/create')}>
                      Create Strategy
                    </Button>
                  </ProtectedAction>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader className="border-b border-border-default">
                      <TableRow className="hover:bg-transparent border-b border-border-default">
                        <TableHead className="text-text-secondary text-xs font-semibold px-4 py-3">Name</TableHead>
                        <TableHead className="text-text-secondary text-xs font-semibold px-4 py-3">Status</TableHead>
                        <TableHead className="text-text-secondary text-xs font-semibold px-4 py-3 text-center">Health</TableHead>
                        <TableHead className="text-text-secondary text-xs font-semibold px-4 py-3 text-right">Win Rate</TableHead>
                        <TableHead className="text-text-secondary text-xs font-semibold px-4 py-3 text-right">R-Capture</TableHead>
                        <TableHead className="text-text-secondary text-xs font-semibold px-4 py-3">Last Signal</TableHead>
                        {!isViewer && (
                          <TableHead className="text-text-secondary text-xs font-semibold px-4 py-3 text-right">Action</TableHead>
                        )}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {strategies!.map((strategy) => {
                        const isDegrading = strategy.status === StrategyStatus.Degrading;
                        const score = strategy.health?.health_score;

                        return (
                          <TableRow 
                            key={strategy.id} 
                            onClick={() => router.push(`/strategies/${strategy.id}`)}
                            className={`cursor-pointer border-b border-border-default transition-colors hover:bg-bg-elevated/40 ${
                              isDegrading ? 'border-l-4 border-l-accent-orange pl-3 bg-accent-orange/5' : ''
                            }`}
                          >
                            <TableCell className="px-4 py-3.5">
                              <div className="flex flex-col">
                                <span className="font-semibold text-text-primary text-sm tracking-tight">{strategy.name}</span>
                                <span className="text-[10px] text-text-secondary tracking-tight mt-0.5 truncate max-w-[150px]">
                                  v{strategy.version} {strategy.description && `• ${strategy.description}`}
                                </span>
                              </div>
                            </TableCell>
                            <TableCell className="px-4 py-3.5">
                              {getStrategyStatusBadge(strategy.status)}
                            </TableCell>
                            <TableCell className="px-4 py-3.5 text-center">
                              {score !== undefined && score !== null ? (
                                <span className={`font-mono font-bold text-sm ${
                                  score > 70 
                                    ? 'text-accent-green' 
                                    : score >= 50 
                                      ? 'text-accent-yellow' 
                                      : 'text-accent-orange'
                                }`}>
                                  {Math.round(score)}
                                </span>
                              ) : (
                                <span className="text-text-secondary font-mono">--</span>
                              )}
                            </TableCell>
                            <TableCell className="px-4 py-3.5 text-right font-mono text-sm">
                              {strategy.health?.win_rate !== undefined && strategy.health?.win_rate !== null ? (
                                <span className="text-text-primary font-medium">{formatPercent(strategy.health.win_rate)}</span>
                              ) : (
                                <span className="text-text-secondary">--</span>
                              )}
                            </TableCell>
                            <TableCell className="px-4 py-3.5 text-right font-mono text-sm">
                              {strategy.health?.r_capture_rate !== undefined && strategy.health?.r_capture_rate !== null ? (
                                <span className="text-text-primary font-medium">{formatPercent(strategy.health.r_capture_rate)}</span>
                              ) : (
                                <span className="text-text-secondary">--</span>
                              )}
                            </TableCell>
                            <TableCell className="px-4 py-3.5 text-xs text-text-secondary">
                              {strategy.last_signal_at ? (
                                <span>{formatDistanceToNow(new Date(strategy.last_signal_at), { addSuffix: true })}</span>
                              ) : (
                                <span>Never</span>
                              )}
                            </TableCell>
                            {!isViewer && (
                              <TableCell className="px-4 py-3.5 text-right">
                                <Button 
                                  size="sm" 
                                  variant="ghost" 
                                  className="h-8 w-8 p-0 text-text-secondary hover:text-text-primary hover:bg-bg-elevated rounded-md"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    router.push(`/strategies/${strategy.id}`);
                                  }}
                                >
                                  <ArrowUpRight className="w-4 h-4" />
                                </Button>
                              </TableCell>
                            )}
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* RIGHT COLUMN: MARKET STATUS & RECENT ACTIVITY (40%) */}
        <div className="lg:col-span-4 flex flex-col gap-6">
          
          {/* Market Status Card */}
          <Card className="bg-bg-surface border-border-default">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-bold tracking-tight text-text-primary">Market Status</CardTitle>
              <CardDescription className="text-xs text-text-secondary">Real-time market session data and session times</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* UTC Clock & active session row */}
              <div className="flex items-center justify-between bg-bg-base/40 p-3 rounded-lg border border-border-default/40">
                <div className="flex flex-col">
                  <span className="text-[10px] text-text-secondary font-semibold uppercase tracking-wider">Current Session</span>
                  <span className="text-sm font-bold text-text-primary tracking-tight mt-0.5">
                    {sessionDetails.label}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`w-2.5 h-2.5 rounded-full ${
                    sessionDetails.current === Session.off 
                      ? 'bg-zinc-600 border border-zinc-500/20' 
                      : 'bg-accent-green pulse-success-dot shadow-[0_0_8px_rgba(63,185,80,0.5)]'
                  }`} />
                  <span className={`font-semibold px-2 py-0.5 rounded text-[10px] uppercase border tracking-wider ${
                    sessionDetails.current === Session.off 
                      ? 'bg-zinc-800 text-zinc-400 border-zinc-700' 
                      : 'bg-accent-green/10 text-accent-green border-accent-green/20'
                  }`}>
                    {sessionDetails.current}
                  </span>
                </div>
              </div>

              {/* Time display */}
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-bg-base/30 p-3 rounded-lg border border-border-default/30 flex flex-col">
                  <span className="text-[10px] text-text-secondary font-semibold uppercase tracking-wider flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-accent-blue" />
                    UTC Time
                  </span>
                  <span className="font-mono text-base font-bold text-text-primary tracking-tight mt-1.5">
                    {getUtcClock()}
                  </span>
                </div>

                <div className="bg-bg-base/30 p-3 rounded-lg border border-border-default/30 flex flex-col">
                  <span className="text-[10px] text-text-secondary font-semibold uppercase tracking-wider flex items-center gap-1.5">
                    <Play className="w-3.5 h-3.5 text-accent-yellow" />
                    Next Session
                  </span>
                  <span className="font-semibold text-text-primary tracking-tight text-xs mt-1">
                    {sessionDetails.next}
                  </span>
                  <span className="font-mono text-[10px] text-accent-yellow mt-0.5">
                    in {sessionDetails.countdown}
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Recent Activity Card */}
          <Card className="bg-bg-surface border-border-default flex-1 flex flex-col justify-between">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base font-bold tracking-tight text-text-primary">Recent Signals</CardTitle>
                <Link href="/signals" className="text-xs text-accent-blue hover:underline font-semibold flex items-center gap-1">
                  View all signals
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </CardHeader>
            <CardContent className="flex-1 flex flex-col justify-between pt-1">
              {isSignalsLoading ? (
                <div className="space-y-3 py-2">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : isSignalsError ? (
                <div className="flex flex-col items-center justify-center py-8 text-center gap-2">
                  <AlertCircle className="w-8 h-8 text-accent-orange" />
                  <span className="text-xs text-text-secondary">Failed to load signals</span>
                  <Button size="sm" variant="outline" className="border-border-default hover:bg-bg-elevated text-xs font-semibold" onClick={() => refetchSignals()}>Retry</Button>
                </div>
              ) : recentSignals!.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-center gap-2">
                  <Zap className="w-8 h-8 text-text-secondary opacity-40" />
                  <span className="text-xs text-text-secondary font-medium">No signals triggered yet</span>
                </div>
              ) : (
                <div className="space-y-2">
                  {recentSignals!.slice(0, 5).map((signal) => {
                    return (
                      <div 
                        key={signal.id} 
                        className="flex items-center justify-between p-2.5 rounded-lg border border-border-default/40 bg-bg-base/20 hover:bg-bg-elevated/30 transition duration-150 cursor-pointer"
                        onClick={() => router.push(`/signals/${signal.id}`)}
                      >
                        <div className="flex items-center gap-3">
                          <div className="flex flex-col">
                            <span className="text-sm font-bold text-text-primary tracking-tight">{signal.pair}</span>
                            <span className="text-[10px] text-text-secondary mt-0.5 tracking-tight font-medium">
                              {signal.type.toUpperCase()} • Triggered {formatDistanceToNow(new Date(signal.triggered_at), { addSuffix: true })}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-4">
                          <div className="flex flex-col items-end">
                            <span className="font-mono text-xs text-text-primary font-bold">
                              {formatRR(signal.planned_rr)} RR
                            </span>
                            <span className="text-[10px] text-text-secondary font-medium">
                              SL @ {signal.sl_price}
                            </span>
                          </div>
                          {getSignalStatusBadge(signal.status)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

      </div>

      {/* ROW 3: PAPER TRADING STATUS WIDGET */}
      <div className="grid grid-cols-1 gap-6">
        <Card className="bg-bg-surface border-border-default">
          <CardHeader className="pb-2">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <CardTitle className="text-base font-bold tracking-tight text-text-primary flex items-center gap-2">
                  <Power className="w-4 h-4 text-accent-green" />
                  Paper Trading Status
                </CardTitle>
                <CardDescription className="text-xs text-text-secondary">
                  {paperStatus?.running
                    ? `${paperStatus.open_trades.length} active paper trade${paperStatus.open_trades.length === 1 ? '' : 's'}`
                    : paperStatus?.feed?.connected
                      ? 'No strategy is forward testing right now. The live data feed is on and saving candles.'
                      : 'Paper trading engine is stopped'}
                </CardDescription>
              </div>
              {!isViewer && (
                <Button
                  size="sm"
                  variant={paperStatus?.running ? 'outline' : 'default'}
                  className={
                    paperStatus?.running
                      ? 'border-rose-500/40 text-rose-400 hover:bg-rose-500/10 text-xs font-semibold'
                      : 'bg-accent-green hover:bg-accent-green/90 text-bg-base text-xs font-bold'
                  }
                  onClick={() => setConfirmPaperAction(paperStatus?.running ? 'stop' : 'start')}
                  disabled={
                    isPaperStatusLoading ||
                    startPaper.isPending ||
                    stopPaper.isPending
                  }
                >
                  {paperStatus?.running ? 'Stop Paper Trading' : 'Start Paper Trading'}
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            {isPaperStatusLoading ? (
              <div className="flex items-center gap-2 text-xs text-text-secondary py-4">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-4 w-32" />
              </div>
            ) : (
              <div className="flex flex-col lg:flex-row lg:items-start gap-6">
                {/* Connection dots */}
                <div className="flex gap-6 lg:gap-8 flex-shrink-0">
                  <ConnectionDot
                    label="Live data feed"
                    connected={Boolean(paperStatus?.feed?.connected)}
                    note={
                      paperStatus?.feed?.connected
                        ? `${paperStatus.feed.streams_live ?? 0}/${paperStatus.feed.streams_total ?? 0} streams`
                        : undefined
                    }
                  />
                  <ConnectionDot
                    label="Binance trader"
                    connected={Boolean(paperStatus?.binance?.connected)}
                    pairs={paperStatus?.binance?.pairs}
                  />
                  <ConnectionDot
                    label="OANDA trader"
                    connected={Boolean(paperStatus?.oanda?.connected)}
                    pairs={paperStatus?.oanda?.pairs}
                  />
                </div>

                {/* Open trades list (first 3) */}
                <div className="flex-1 min-w-0">
                  {paperStatus?.open_trades.length === 0 ? (
                    <div className="text-center py-4 text-xs text-text-secondary italic">
                      No open paper trades right now.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {(paperStatus?.open_trades ?? []).slice(0, 3).map((t) => {
                        const r = computeCurrentR(t);
                        return (
                          <div
                            key={`${t.pair}-${t.signal_id}`}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-bg-elevated border border-border-default text-xs"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="font-bold text-text-primary">{t.pair}</span>
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded uppercase ${
                                  t.direction === 'long'
                                    ? 'bg-accent-green/15 text-accent-green'
                                    : 'bg-rose-500/15 text-rose-400'
                                }`}
                              >
                                {t.direction}
                              </span>
                              <span className="text-text-secondary/70 hidden sm:inline">
                                entry {t.entry_price} · SL {t.sl_price}
                              </span>
                            </div>
                            <span
                              className={`font-mono font-bold ${(r ?? 0) >= 0 ? 'text-accent-green' : 'text-rose-400'}`}
                            >
                              {r !== null ? `${r >= 0 ? '+' : ''}${r.toFixed(2)}R` : '—'}
                            </span>
                          </div>
                        );
                      })}
                      {(paperStatus?.open_trades.length ?? 0) > 3 && (
                        <div className="text-[10px] text-text-secondary/70 px-1 pt-1">
                          +{paperStatus!.open_trades.length - 3} more
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Confirm start/stop modal */}
      <Dialog
        open={confirmPaperAction !== null}
        onOpenChange={(open) => !open && setConfirmPaperAction(null)}
      >
        <DialogContent className="bg-bg-surface border-border-default text-text-primary sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <Power className="w-5 h-5 text-accent-green" />
              {confirmPaperAction === 'stop'
                ? 'Stop Paper Trading'
                : 'Start Paper Trading'}
            </DialogTitle>
            <DialogDescription className="text-text-secondary text-xs">
              {confirmPaperAction === 'stop'
                ? 'This will stop both Binance and OANDA paper streams. Open paper trades will be paused and not auto-managed.'
                : 'This starts Binance and OANDA paper trading streams for all ForwardTesting and Active strategies.'}
            </DialogDescription>
          </DialogHeader>
          {confirmPaperAction === 'start' && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-accent-yellow/5 border border-accent-yellow/20">
              <AlertTriangle className="w-4 h-4 text-accent-yellow flex-shrink-0 mt-0.5" />
              <span className="text-xs text-text-secondary">
                Paper trades are simulated but still consume engine resources. Only start when you have at least one ForwardTesting or Active strategy.
              </span>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setConfirmPaperAction(null)}
              className="border-border-default text-text-primary hover:bg-bg-elevated"
            >
              Cancel
            </Button>
            <Button
              onClick={handleConfirmPaperAction}
              disabled={startPaper.isPending || stopPaper.isPending}
              className={
                confirmPaperAction === 'stop'
                  ? 'bg-rose-500 hover:bg-rose-500/90 text-white font-bold'
                  : 'bg-accent-green hover:bg-accent-green/90 text-bg-base font-bold'
              }
            >
              {startPaper.isPending || stopPaper.isPending
                ? 'Working...'
                : confirmPaperAction === 'stop'
                ? 'Stop Trading'
                : 'Start Trading'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}

function computeCurrentR(t: {
  last_price?: number;
  entry_price: number;
  sl_price: number;
  direction: 'long' | 'short';
}): number | null {
  if (!t.last_price || !t.entry_price || !t.sl_price) return null;
  const slDist = Math.abs(t.entry_price - t.sl_price);
  if (slDist === 0) return null;
  return t.direction === 'long'
    ? (t.last_price - t.entry_price) / slDist
    : (t.entry_price - t.last_price) / slDist;
}

function ConnectionDot({
  label,
  connected,
  pairs,
  note,
}: {
  label: string;
  connected: boolean;
  pairs?: string[];
  note?: string;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <div className="relative mt-0.5">
        <span
          className={`block w-2.5 h-2.5 rounded-full ${
            connected ? 'bg-accent-green' : 'bg-rose-500'
          }`}
        />
        {connected && (
          <span className="absolute inset-0 rounded-full bg-accent-green/40 animate-ping" />
        )}
      </div>
      <div>
        <div className="text-xs font-bold text-text-primary">{label}</div>
        <div className="text-[10px] text-text-secondary">
          {connected ? 'Connected' : label.endsWith('trader') ? 'Not running' : 'Disconnected'}
          {note && <span className="ml-1 text-text-secondary/70">· {note}</span>}
          {pairs && pairs.length > 0 && (
            <span className="ml-1 text-text-secondary/70">· {pairs.length} pairs</span>
          )}
        </div>
      </div>
    </div>
  );
}
