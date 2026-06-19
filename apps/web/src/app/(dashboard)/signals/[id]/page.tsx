'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Loader2,
  Calendar,
  DollarSign,
  TrendingUp,
  AlertTriangle,
  Check,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Activity,
  Info
} from 'lucide-react';
import {
  useSignal,
  useUpdateSignalStatus,
  useRecordSignalOutcome,
  useRecordSignalEarlyExit,
  useRecordSignalNotTaken,
  useReanalyzeSignal
} from '@/hooks/use-signals';
import {
  Signal,
  SignalStatus,
  SignalOutcome,
  EarlyExitReason,
  SignalType
} from '@quant-os/shared-types';
import { SignalMiniChart } from '@/components/charts/signal-mini-chart';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import { toast } from '@/stores/toast.store';
import { useRole } from '@/hooks/use-role';
import { format } from 'date-fns';

const getSignalStatusStyles = (status: SignalStatus) => {
  const styles: Record<SignalStatus, { bg: string; border: string; text: string; dot: string }> = {
    [SignalStatus.Generated]: {
      bg: 'bg-zinc-500/10',
      border: 'border-zinc-500/20',
      text: 'text-zinc-400',
      dot: 'bg-zinc-400',
    },
    [SignalStatus.AIAnalyzed]: {
      bg: 'bg-indigo-500/10',
      border: 'border-indigo-500/20',
      text: 'text-indigo-400',
      dot: 'bg-indigo-400',
    },
    [SignalStatus.PendingReview]: {
      bg: 'bg-amber-500/10',
      border: 'border-amber-500/20',
      text: 'text-amber-400',
      dot: 'bg-amber-400',
    },
    [SignalStatus.Approved]: {
      bg: 'bg-sky-500/10',
      border: 'border-sky-500/20',
      text: 'text-sky-400',
      dot: 'bg-sky-400',
    },
    [SignalStatus.Rejected]: {
      bg: 'bg-rose-500/10',
      border: 'border-rose-500/20',
      text: 'text-rose-400',
      dot: 'bg-rose-400',
    },
    [SignalStatus.NotTakenMissed]: {
      bg: 'bg-neutral-600/10',
      border: 'border-neutral-600/20',
      text: 'text-neutral-400',
      dot: 'bg-neutral-500',
    },
    [SignalStatus.NotTakenSkipped]: {
      bg: 'bg-slate-500/10',
      border: 'border-slate-500/20',
      text: 'text-slate-400',
      dot: 'bg-slate-400',
    },
    [SignalStatus.Executed]: {
      bg: 'bg-emerald-500/10',
      border: 'border-emerald-500/20',
      text: 'text-emerald-400',
      dot: 'bg-emerald-400',
    },
    [SignalStatus.ClosedWin]: {
      bg: 'bg-emerald-500/20',
      border: 'border-emerald-500/30',
      text: 'text-emerald-400 font-semibold',
      dot: 'bg-emerald-400',
    },
    [SignalStatus.ClosedLoss]: {
      bg: 'bg-rose-500/20',
      border: 'border-rose-500/30',
      text: 'text-rose-400 font-semibold',
      dot: 'bg-rose-400',
    },
    [SignalStatus.ClosedEarlyExit]: {
      bg: 'bg-orange-500/15',
      border: 'border-orange-500/20',
      text: 'text-orange-400',
      dot: 'bg-orange-400',
    },
    [SignalStatus.ClosedBreakeven]: {
      bg: 'bg-teal-500/15',
      border: 'border-teal-500/20',
      text: 'text-teal-400',
      dot: 'bg-teal-400',
    },
    [SignalStatus.Expired]: {
      bg: 'bg-neutral-800/20',
      border: 'border-neutral-800/30',
      text: 'text-neutral-500',
      dot: 'bg-neutral-600',
    },
  };
  return styles[status] || { bg: 'bg-zinc-500/10', border: 'border-zinc-500/20', text: 'text-zinc-400', dot: 'bg-zinc-400' };
};

const getOutcomeBadgeStyles = (outcome: SignalOutcome | null | undefined) => {
  if (!outcome) return 'bg-zinc-500/10 border-zinc-500/20 text-zinc-400';
  switch (outcome) {
    case SignalOutcome.win:
      return 'bg-emerald-500/20 border-emerald-500/30 text-emerald-400';
    case SignalOutcome.loss:
      return 'bg-rose-500/20 border-rose-500/30 text-rose-400';
    case SignalOutcome.breakeven:
      return 'bg-teal-500/15 border-teal-500/20 text-teal-400';
    case SignalOutcome.early_exit:
      return 'bg-orange-500/15 border-orange-500/20 text-orange-400';
    case SignalOutcome.expired:
      return 'bg-neutral-800/20 border-neutral-800/30 text-neutral-500';
    case SignalOutcome.not_taken:
      return 'bg-slate-500/10 border-slate-500/20 text-slate-400';
    default:
      return 'bg-zinc-500/10 border-zinc-500/20 text-zinc-400';
  }
};

const getRRColor = (rr: number | null | undefined) => {
  if (rr === undefined || rr === null) return 'text-text-secondary';
  const val = Number(rr);
  if (val >= 3.0) return 'text-accent-green font-semibold';
  if (val >= 2.0) return 'text-accent-yellow font-medium';
  return 'text-text-secondary';
};

const getAIConfColor = (score: number | null | undefined) => {
  if (score === undefined || score === null) return 'text-text-secondary';
  const val = Number(score);
  if (val >= 70) return 'text-accent-green font-semibold';
  if (val >= 50) return 'text-accent-yellow font-medium';
  return 'text-accent-orange font-medium';
};

const formatRRBadgeStyles = (rr: number) => {
  if (rr >= 3) {
    return 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30';
  } else if (rr >= 2) {
    return 'bg-amber-500/10 text-amber-400 border border-amber-500/30';
  } else {
    return 'bg-zinc-550/10 text-zinc-400 border border-zinc-500/20';
  }
};

export default function SignalDetailPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const { id } = params;
  const { isViewer } = useRole();

  // Queries & Mutations
  const { data: signal, isLoading, error, refetch } = useSignal(id);
  const updateStatusMutation = useUpdateSignalStatus();
  const recordOutcomeMutation = useRecordSignalOutcome();
  const recordEarlyExitMutation = useRecordSignalEarlyExit();
  const recordNotTakenMutation = useRecordSignalNotTaken();
  const reanalyzeSignalMutation = useReanalyzeSignal();

  // Notes state
  const [notes, setNotes] = useState('');
  const [notesSaving, setNotesSaving] = useState<'idle' | 'saving' | 'saved'>('idle');

  // Early Exit Form State
  const [showEarlyExitForm, setShowEarlyExitForm] = useState(false);
  const [exitPrice, setExitPrice] = useState('');
  const [exitReason, setExitReason] = useState<EarlyExitReason>(EarlyExitReason.discretion);
  const [exitZoneType, setExitZoneType] = useState('FVG');
  const [exitNotes, setExitNotes] = useState('');

  // Keep notes state synced
  useEffect(() => {
    if (signal) {
      setNotes(signal.human_notes || '');
      setExitPrice(String(signal.entry_price));
    }
  }, [signal]);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-6 py-4 animate-pulse">
        <div className="flex items-center justify-between">
          <div className="h-6 w-32 bg-bg-surface rounded" />
          <div className="h-6 w-48 bg-bg-surface rounded" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          <div className="lg:col-span-3 space-y-6">
            <div className="h-[300px] w-full bg-bg-surface rounded-xl" />
            <div className="grid grid-cols-3 gap-4">
              <div className="h-20 bg-bg-surface rounded-xl" />
              <div className="h-20 bg-bg-surface rounded-xl" />
              <div className="h-20 bg-bg-surface rounded-xl" />
            </div>
            <div className="h-24 w-full bg-bg-surface rounded-xl" />
            <div className="h-32 w-full bg-bg-surface rounded-xl" />
          </div>
          <div className="lg:col-span-2 space-y-6">
            <div className="h-28 bg-bg-surface rounded-xl" />
            <div className="h-40 bg-bg-surface rounded-xl" />
            <div className="h-32 bg-bg-surface rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !signal) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-center min-h-[400px]">
        <AlertCircle className="w-12 h-12 text-rose-400 mb-4" />
        <h3 className="text-lg font-bold text-text-primary">Signal not found</h3>
        <p className="text-sm text-text-secondary mt-1 mb-6">
          The signal with ID {id} could not be loaded or does not exist.
        </p>
        <Link href="/signals">
          <Button variant="outline">Back to Signals</Button>
        </Link>
      </div>
    );
  }

  // Formatting dates
  const formatDate = (dateStr: string) => {
    try {
      return format(new Date(dateStr), 'yyyy-MM-dd HH:mm:ss');
    } catch {
      return dateStr;
    }
  };

  const formatTimelineDate = (dateStr?: string | null) => {
    if (!dateStr) return null;
    try {
      return format(new Date(dateStr), 'MMM dd, HH:mm');
    } catch {
      return null;
    }
  };

  // Timeline config
  const timelineSteps = [
    { label: 'Generated', getTimestamp: (s: Signal) => s.triggered_at },
    { label: 'AI Analyzed', getTimestamp: (s: Signal) => s.triggered_at },
    { label: 'Pending Review', getTimestamp: (s: Signal) => s.triggered_at },
    { label: 'Approved', getTimestamp: (s: Signal) => s.executed_at || s.triggered_at },
    { label: 'Executed', getTimestamp: (s: Signal) => s.executed_at },
    { label: 'Closed', getTimestamp: (s: Signal) => s.closed_at || s.expired_at },
  ];

  const getStepStatus = (index: number, status: SignalStatus) => {
    const statusOrder: Record<SignalStatus, number> = {
      [SignalStatus.Generated]: 0,
      [SignalStatus.AIAnalyzed]: 1,
      [SignalStatus.PendingReview]: 2,
      [SignalStatus.Approved]: 3,
      [SignalStatus.Executed]: 4,
      [SignalStatus.ClosedWin]: 5,
      [SignalStatus.ClosedLoss]: 5,
      [SignalStatus.ClosedEarlyExit]: 5,
      [SignalStatus.ClosedBreakeven]: 5,
      [SignalStatus.Rejected]: 5,
      [SignalStatus.NotTakenMissed]: 5,
      [SignalStatus.NotTakenSkipped]: 5,
      [SignalStatus.Expired]: 5,
    };

    const currentIdx = statusOrder[status] ?? 0;
    return {
      isCompleted: index <= currentIdx,
      isActive: index === currentIdx,
    };
  };

  // Actions
  const handleApprove = async () => {
    try {
      await updateStatusMutation.mutateAsync({ id: signal.id, status: SignalStatus.Approved });
      toast.success('Signal Approved', 'Signal was successfully approved for execution.');
      refetch();
    } catch (err: any) {
      toast.error('Approval failed', err.message);
    }
  };

  const handleReject = async () => {
    try {
      await updateStatusMutation.mutateAsync({ id: signal.id, status: SignalStatus.Rejected });
      toast.success('Signal Rejected', 'Signal has been marked as rejected.');
      refetch();
    } catch (err: any) {
      toast.error('Rejection failed', err.message);
    }
  };

  const handleSkip = async () => {
    try {
      await recordNotTakenMutation.mutateAsync({
        id: signal.id,
        reason: 'chose_skip',
        notes: 'Chose to skip from signal detail page.'
      });
      toast.success('Signal Skipped', 'Signal recorded as skipped.');
      refetch();
    } catch (err: any) {
      toast.error('Skip failed', err.message);
    }
  };

  const handleMissed = async () => {
    try {
      await recordNotTakenMutation.mutateAsync({
        id: signal.id,
        reason: 'missed',
        notes: 'Marked as missed from signal detail page.'
      });
      toast.success('Signal Missed', 'Signal recorded as missed.');
      refetch();
    } catch (err: any) {
      toast.error('Failed to record missed', err.message);
    }
  };

  const handleExecute = async () => {
    try {
      await updateStatusMutation.mutateAsync({ id: signal.id, status: SignalStatus.Executed });
      toast.success('Signal Executed', 'Signal has been transitioned to executed.');
      refetch();
    } catch (err: any) {
      toast.error('Failed to execute', err.message);
    }
  };

  const handleRecordOutcome = async (outcome: SignalOutcome) => {
    try {
      let closePrice = signal.entry_price;
      if (outcome === SignalOutcome.win) closePrice = signal.tp_price;
      if (outcome === SignalOutcome.loss) closePrice = signal.sl_price;

      await recordOutcomeMutation.mutateAsync({
        id: signal.id,
        outcome,
        close_price: closePrice,
        human_notes: notes || null,
      });
      toast.success(`Outcome Recorded: ${outcome.toUpperCase()}`, 'Signal has been resolved.');
      refetch();
    } catch (err: any) {
      toast.error('Outcome recording failed', err.message);
    }
  };

  const handleEarlyExitSubmit = async () => {
    const priceNum = parseFloat(exitPrice);
    if (isNaN(priceNum) || priceNum <= 0) {
      toast.warning('Invalid Price', 'Please enter a positive numeric exit price.');
      return;
    }

    try {
      await recordEarlyExitMutation.mutateAsync({
        id: signal.id,
        exit_price: priceNum,
        reason: exitReason,
        zone_type: exitZoneType,
        human_notes: exitNotes || null,
      });
      toast.success('Early Exit Recorded', `Signal exited early at ${priceNum}.`);
      setShowEarlyExitForm(false);
      setExitNotes('');
      refetch();
    } catch (err: any) {
      toast.error('Early exit failed', err.message);
    }
  };

  const handleNotesBlur = async () => {
    if (notes === (signal.human_notes || '')) return;

    setNotesSaving('saving');
    try {
      await updateStatusMutation.mutateAsync({
        id: signal.id,
        status: signal.status,
        human_notes: notes,
      });
      setNotesSaving('saved');
      setTimeout(() => setNotesSaving('idle'), 2000);
      refetch();
    } catch {
      setNotesSaving('idle');
      toast.error('Save Failed', 'Failed to auto-save human notes.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Back Button */}
      <Link
        href="/signals"
        className="flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary transition-colors w-fit font-bold uppercase tracking-wider"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>← All Signals</span>
      </Link>

      {/* Title Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-border-default/50">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-black tracking-tight text-text-primary">
              {signal.pair}
            </h1>
            <Badge
              variant="outline"
              className={`text-[10px] py-0.5 px-2 uppercase tracking-wider font-bold rounded ${
                signal.type === 'live'
                  ? 'bg-accent-green/20 border-accent-green/30 text-accent-green'
                  : signal.type === 'paper'
                  ? 'bg-accent-blue/15 border-accent-blue/20 text-accent-blue'
                  : 'bg-zinc-500/10 border-zinc-500/20 text-zinc-400'
              }`}
            >
              {signal.type}
            </Badge>
          </div>
          <p className="text-xs text-text-secondary font-mono mt-1">
            Signal ID: {signal.id}
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs text-text-secondary">
          <Calendar className="w-4 h-4 text-accent-blue" />
          <span>Triggered: {formatDate(signal.triggered_at)}</span>
        </div>
      </div>

      {/* Main Two-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Left Column (60%) */}
        <div className="lg:col-span-3 space-y-6">
          {/* Mini Chart */}
          <div className="bg-bg-surface border border-border-default rounded-xl p-4 shadow-sm relative">
            <SignalMiniChart signal={signal} height={300} />
          </div>

          {/* Price Block */}
          <div className="grid grid-cols-3 gap-4">
            {/* Entry Price */}
            <div className="bg-bg-surface border border-border-default p-4 rounded-xl shadow-sm text-center">
              <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block mb-1">
                Entry Price
              </span>
              <span className="text-lg font-mono font-bold text-accent-blue">
                {Number(signal.entry_price).toLocaleString()}
              </span>
            </div>

            {/* Stop Loss */}
            <div className="bg-bg-surface border border-border-default p-4 rounded-xl shadow-sm text-center">
              <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block mb-1">
                Stop Loss
              </span>
              <span className="text-lg font-mono font-bold text-rose-400 block">
                {Number(signal.sl_price).toLocaleString()}
              </span>
              <span className="text-[10px] text-text-secondary mt-1 block">
                Risk: 1.0 R
              </span>
            </div>

            {/* Take Profit */}
            <div className="bg-bg-surface border border-border-default p-4 rounded-xl shadow-sm text-center">
              <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block mb-1">
                Take Profit
              </span>
              <span className="text-lg font-mono font-bold text-accent-green block">
                {Number(signal.tp_price).toLocaleString()}
              </span>
              <span className="text-[10px] text-text-secondary mt-1 block">
                Reward: {Number(signal.planned_rr).toFixed(1)} R
              </span>
            </div>
          </div>

          {/* Planned RR Badge Card */}
          <div className="bg-bg-surface border border-border-default p-4 rounded-xl shadow-sm flex items-center justify-between">
            <div>
              <h4 className="text-xs font-bold text-text-secondary uppercase tracking-wider">
                Planned Risk-to-Reward Ratio
              </h4>
              <p className="text-[11px] text-text-secondary mt-0.5">
                Target ratio configured for this signal candidate
              </p>
            </div>
            <Badge
              className={`text-lg font-black px-4 py-1.5 rounded-xl ${formatRRBadgeStyles(
                signal.planned_rr
              )}`}
            >
              1:{Number(signal.planned_rr).toFixed(2)}
            </Badge>
          </div>

          {/* Timeline */}
          <div className="bg-bg-surface border border-border-default p-5 rounded-xl shadow-sm space-y-4">
            <h4 className="text-xs font-bold text-text-secondary uppercase tracking-wider">
              Signal Execution Timeline
            </h4>
            <div className="relative flex items-center justify-between py-4 select-none">
              {/* Background Line */}
              <div className="absolute left-0 right-0 top-[28px] -translate-y-1/2 h-0.5 bg-border-default -z-10" />

              {timelineSteps.map((step, idx) => {
                const { isCompleted, isActive } = getStepStatus(idx, signal.status);
                const timestamp = step.getTimestamp(signal);
                const formattedTime = isCompleted && timestamp ? formatTimelineDate(timestamp) : null;

                return (
                  <div key={step.label} className="flex flex-col items-center relative flex-1 text-center">
                    {/* Circle */}
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center border-2 text-xs font-bold transition-all duration-300 ${
                        isActive
                          ? 'bg-bg-surface border-accent-blue text-accent-blue shadow-[0_0_8px_rgba(56,139,253,0.5)] ring-4 ring-accent-blue/10'
                          : isCompleted
                          ? 'bg-accent-blue border-accent-blue text-white'
                          : 'bg-bg-surface border-border-default text-text-secondary'
                      }`}
                    >
                      {isCompleted && !isActive ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        idx + 1
                      )}
                    </div>

                    {/* Label */}
                    <span
                      className={`text-[9px] font-extrabold uppercase tracking-wider mt-2.5 transition-colors duration-300 ${
                        isActive ? 'text-accent-blue' : 'text-text-secondary'
                      }`}
                    >
                      {step.label}
                    </span>

                    {/* Time */}
                    {formattedTime ? (
                      <span className="text-[8px] font-mono text-text-secondary/75 mt-0.5 whitespace-nowrap block">
                        {formattedTime}
                      </span>
                    ) : (
                      <span className="text-[8px] opacity-0 mt-0.5 select-none block">—</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Meta Grid */}
          <div className="bg-bg-surface border border-border-default p-4 rounded-xl shadow-sm space-y-3">
            <h4 className="text-xs font-bold text-text-secondary uppercase tracking-wider">
              Market Context & Metadata
            </h4>
            <div className="grid grid-cols-3 gap-4 pt-1">
              <div className="flex flex-col">
                <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider mb-0.5">
                  Session
                </span>
                <span className="text-xs font-semibold text-text-primary capitalize">
                  {signal.session || 'N/A'}
                </span>
              </div>
              <div className="flex flex-col">
                <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider mb-0.5">
                  Asset Class
                </span>
                <span className="text-xs font-semibold text-text-primary capitalize">
                  {signal.asset_class || 'N/A'}
                </span>
              </div>
              <div className="flex flex-col">
                <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider mb-0.5">
                  Pair
                </span>
                <span className="text-xs font-bold text-text-primary tracking-tight">
                  {signal.pair}
                </span>
              </div>

              <div className="flex flex-col border-t border-border-default/45 pt-3">
                <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider mb-0.5">
                  Market Regime
                </span>
                <span className="text-xs font-semibold text-text-primary capitalize">
                  {signal.market_regime || 'Neutral / Range'}
                </span>
              </div>
              <div className="flex flex-col border-t border-border-default/45 pt-3">
                <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider mb-0.5">
                  HTF Bias
                </span>
                <span className="text-xs font-semibold text-text-primary uppercase">
                  {signal.htf_bias || 'N/A'}
                </span>
              </div>
              <div className="flex flex-col border-t border-border-default/45 pt-3">
                <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider mb-0.5">
                  News Impact
                </span>
                <span className="text-xs font-semibold text-text-primary flex items-center gap-1.5 capitalize">
                  <AlertTriangle className="w-3.5 h-3.5 text-accent-orange" />
                  {signal.news_impact_level || 'None'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column (40%) */}
        <div className="lg:col-span-2 space-y-6">
          {/* Status Card */}
          <Card className="bg-bg-surface border border-border-default shadow-sm overflow-hidden">
            <CardHeader className="pb-3 border-b border-border-default/30">
              <CardTitle className="text-xs font-bold text-text-secondary uppercase tracking-wider">
                Current Status
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-4 space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                {/* Big Status Badge */}
                <Badge
                  variant="outline"
                  className={`text-xs py-1 px-3 rounded-full border flex items-center gap-1.5 w-fit ${
                    getSignalStatusStyles(signal.status).bg
                  } ${getSignalStatusStyles(signal.status).border} ${
                    getSignalStatusStyles(signal.status).text
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      getSignalStatusStyles(signal.status).dot
                    }`}
                  />
                  {signal.status}
                </Badge>

                {/* Outcome Badge */}
                {signal.outcome && (
                  <Badge
                    variant="outline"
                    className={`text-xs py-1 px-3 rounded capitalize ${getOutcomeBadgeStyles(
                      signal.outcome
                    )}`}
                  >
                    {signal.outcome.replace('_', ' ')}
                  </Badge>
                )}

                {/* Actual RR */}
                {signal.actual_rr !== null && signal.actual_rr !== undefined && (
                  <Badge
                    variant="outline"
                    className={`text-xs py-1 px-3 rounded-full ${getRRColor(signal.actual_rr)}`}
                  >
                    Got: 1:{Number(signal.actual_rr).toFixed(2)}
                  </Badge>
                )}
              </div>

              {/* View Only Banner */}
              {isViewer && (
                <div className="flex items-start gap-2 p-2.5 bg-accent-orange/10 border border-accent-orange/20 rounded-lg text-[11px] text-accent-orange">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>View Only Mode. You do not have permissions to execute transitions.</span>
                </div>
              )}

              {/* Terminal message for terminal states */}
              {(signal.status === SignalStatus.ClosedWin ||
                signal.status === SignalStatus.ClosedLoss ||
                signal.status === SignalStatus.ClosedEarlyExit ||
                signal.status === SignalStatus.ClosedBreakeven ||
                signal.status === SignalStatus.Rejected ||
                signal.status === SignalStatus.NotTakenMissed ||
                signal.status === SignalStatus.NotTakenSkipped ||
                signal.status === SignalStatus.Expired) && (
                <div className="p-3 bg-bg-base/30 border border-border-default/50 rounded-lg flex items-center gap-2 text-text-secondary">
                  <CheckCircle2 className="w-4 h-4 text-text-secondary shrink-0" />
                  <span className="text-[10px] font-semibold leading-tight">
                    This signal is in a terminal state. Outcome is finalized.
                  </span>
                </div>
              )}

              {/* Action Buttons (conditional on status) */}
              {!isViewer && (
                <div className="space-y-2 pt-2">
                  {/* Pending review transitions */}
                  {(signal.status === SignalStatus.PendingReview ||
                    signal.status === SignalStatus.Generated ||
                    signal.status === SignalStatus.AIAnalyzed) && (
                    <div className="flex flex-col gap-2">
                      <div className="flex gap-2">
                        <Button
                          onClick={handleApprove}
                          className="flex-1 bg-accent-green hover:bg-accent-green/90 text-bg-base font-bold text-xs h-9"
                          disabled={updateStatusMutation.isPending}
                        >
                          {updateStatusMutation.isPending && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                          )}
                          Approve
                        </Button>
                        <Button
                          variant="outline"
                          onClick={handleSkip}
                          className="flex-1 border-border-default text-text-primary hover:bg-bg-elevated text-xs h-9"
                          disabled={recordNotTakenMutation.isPending}
                        >
                          Skip
                        </Button>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          onClick={handleMissed}
                          className="flex-1 border-border-default text-text-secondary hover:text-text-primary hover:bg-bg-elevated text-xs h-9"
                          disabled={recordNotTakenMutation.isPending}
                        >
                          Missed
                        </Button>
                        <Button
                          variant="outline"
                          onClick={handleReject}
                          className="flex-1 border-rose-500/30 text-rose-400 hover:bg-rose-500/10 hover:border-rose-500/50 text-xs h-9"
                          disabled={updateStatusMutation.isPending}
                        >
                          Reject
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Transition from Approved -> Executed */}
                  {signal.status === SignalStatus.Approved && (
                    <div className="flex flex-col gap-2">
                      <Button
                        onClick={handleExecute}
                        className="w-full bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-bold text-xs h-9.5 flex items-center justify-center gap-1.5"
                        disabled={updateStatusMutation.isPending}
                      >
                        {updateStatusMutation.isPending && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        )}
                        <DollarSign className="w-4 h-4" />
                        Execute Trade Action
                      </Button>
                      <Button
                        variant="outline"
                        onClick={handleReject}
                        className="w-full border-rose-500/30 text-rose-400 hover:bg-rose-500/10 text-xs h-9"
                        disabled={updateStatusMutation.isPending}
                      >
                        Reject (Invalid)
                      </Button>
                    </div>
                  )}

                  {/* Executed transitions */}
                  {signal.status === SignalStatus.Executed && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-3 gap-2">
                        <Button
                          onClick={() => handleRecordOutcome(SignalOutcome.win)}
                          className="bg-accent-green hover:bg-accent-green/90 text-bg-base font-bold text-xs h-9"
                          disabled={recordOutcomeMutation.isPending}
                        >
                          Win
                        </Button>
                        <Button
                          onClick={() => handleRecordOutcome(SignalOutcome.loss)}
                          className="bg-accent-orange hover:bg-accent-orange/90 text-bg-base font-bold text-xs h-9"
                          disabled={recordOutcomeMutation.isPending}
                        >
                          Loss
                        </Button>
                        <Button
                          onClick={() => handleRecordOutcome(SignalOutcome.breakeven)}
                          className="bg-zinc-650 hover:bg-zinc-600 border border-zinc-500/30 text-text-primary font-bold text-xs h-9"
                          disabled={recordOutcomeMutation.isPending}
                        >
                          Breakeven
                        </Button>
                      </div>
                      <Button
                        variant="outline"
                        onClick={() => setShowEarlyExitForm(!showEarlyExitForm)}
                        className={`w-full text-xs h-9.5 font-bold ${
                          showEarlyExitForm
                            ? 'bg-accent-yellow/10 border-accent-yellow/50 text-accent-yellow'
                            : 'border-accent-yellow/45 text-accent-yellow hover:bg-accent-yellow/10'
                        }`}
                      >
                        {showEarlyExitForm ? 'Close Early Exit Form' : 'Record Early Exit'}
                      </Button>
                    </div>
                  )}

                  {/* Launch Replay Viewer for completed trades */}
                  {(signal.type === SignalType.backtest ||
                    signal.status === SignalStatus.Executed ||
                    signal.status === SignalStatus.ClosedWin ||
                    signal.status === SignalStatus.ClosedLoss ||
                    signal.status === SignalStatus.ClosedEarlyExit ||
                    signal.status === SignalStatus.ClosedBreakeven) && (
                    <Button
                      onClick={() => router.push(`/signals/${signal.id}/replay`)}
                      className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center justify-center gap-1.5 py-2 h-9 mt-1 shadow-md shadow-indigo-600/10"
                    >
                      <Activity className="w-4 h-4" />
                      Launch Replay Viewer
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Early Exit Form (only if Executed and Toggled) */}
          {signal.status === SignalStatus.Executed && showEarlyExitForm && !isViewer && (
            <Card className="bg-bg-surface border border-accent-yellow/30 shadow-md">
              <CardHeader className="pb-3 border-b border-border-default/30">
                <CardTitle className="text-xs font-bold text-accent-yellow uppercase tracking-wider flex items-center gap-1">
                  <TrendingUp className="w-3.5 h-3.5 text-accent-yellow" />
                  Early Exit details
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-4 space-y-3.5">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-[10px] text-text-secondary font-bold uppercase">Exit Price</Label>
                    <Input
                      type="number"
                      step="any"
                      value={exitPrice}
                      onChange={(e) => setExitPrice(e.target.value)}
                      placeholder="e.g. 1.0542"
                      className="bg-bg-base border-border-default text-xs h-8.5 font-mono"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[10px] text-text-secondary font-bold uppercase">Reason</Label>
                    <Select value={exitReason} onValueChange={(val) => setExitReason(val as EarlyExitReason)}>
                      <SelectTrigger className="bg-bg-base border-border-default text-xs h-8.5">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-bg-surface border-border-default text-text-primary text-xs">
                        {Object.values(EarlyExitReason).map((reason) => (
                          <SelectItem key={reason} value={reason} className="text-xs">
                            {reason.replace('_', ' ')}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1 col-span-2">
                    <Label className="text-[10px] text-text-secondary font-bold uppercase">Zone Type</Label>
                    <Select value={exitZoneType} onValueChange={setExitZoneType}>
                      <SelectTrigger className="bg-bg-base border-border-default text-xs h-8.5">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-bg-surface border-border-default text-text-primary text-xs">
                        {['FVG', 'OB', 'supply_demand', 'liquidity', 'structure', 'other'].map((zone) => (
                          <SelectItem key={zone} value={zone} className="text-xs">
                            {zone.replace('_', ' ')}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-[10px] text-text-secondary font-bold uppercase">Human Notes</Label>
                  <textarea
                    rows={2}
                    value={exitNotes}
                    onChange={(e) => setExitNotes(e.target.value)}
                    placeholder="Describe structure shift or exit rationale..."
                    className="w-full bg-bg-base border border-border-default rounded-lg text-xs p-2.5 focus:border-accent-green focus:outline-none"
                  />
                </div>

                <Button
                  onClick={handleEarlyExitSubmit}
                  className="w-full bg-accent-yellow hover:bg-accent-yellow/90 text-bg-base font-bold text-xs h-9 mt-2"
                  disabled={recordEarlyExitMutation.isPending}
                >
                  {recordEarlyExitMutation.isPending && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                  )}
                  Record Early Exit
                </Button>
              </CardContent>
            </Card>
          )}

          {/* AI Analysis Card */}
          <Card className="bg-bg-surface border border-border-default shadow-sm overflow-hidden">
            <CardHeader className="pb-3 border-b border-border-default/30 flex flex-row items-center justify-between">
              <CardTitle className="text-xs font-bold text-text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-indigo-400" />
                AI Analysis
              </CardTitle>
              {/* Re-analyze option for pending signals */}
              {!isViewer &&
                (signal.status === SignalStatus.Generated ||
                  signal.status === SignalStatus.AIAnalyzed ||
                  signal.status === SignalStatus.PendingReview) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={reanalyzeSignalMutation.isPending}
                    onClick={async () => {
                      try {
                        await reanalyzeSignalMutation.mutateAsync({ id: signal.id });
                        toast.info('Re-analysis Queued', 'AI analysis job has been queued.');
                        refetch();
                      } catch {
                        toast.error('Re-analyze Failed', 'Could not queue AI analysis.');
                      }
                    }}
                    className="h-6 px-2 text-[10px] border-indigo-500/30 text-indigo-400 hover:bg-indigo-500/10 disabled:opacity-40"
                  >
                    {reanalyzeSignalMutation.isPending ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      'Re-analyze'
                    )}
                  </Button>
                )}
            </CardHeader>
            <CardContent className="pt-4">
              {signal.status === SignalStatus.Generated && (
                <div className="flex flex-col items-center justify-center py-6 gap-2 text-xs text-indigo-400/80">
                  <Loader2 className="w-5 h-5 animate-spin text-indigo-400" />
                  <span>AI analysis pending...</span>
                </div>
              )}

              {signal.status !== SignalStatus.Generated &&
                (signal.ai_confidence === null || signal.ai_confidence === undefined) && (
                  <div className="flex flex-col items-center justify-center py-6 gap-2 text-xs text-indigo-400/80">
                    <Loader2 className="w-5 h-5 animate-spin text-indigo-400" />
                    <span>AI analysis pending...</span>
                  </div>
                )}

              {signal.ai_confidence !== null && signal.ai_confidence !== undefined && (
                <div className="space-y-4">
                  {/* Confidence + Recommendation Grid */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-bg-base/40 border border-border-default/45 rounded-lg p-3 text-center">
                      <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider block mb-0.5">
                        Confidence
                      </span>
                      <span className={`text-2xl font-black font-mono ${getAIConfColor(signal.ai_confidence)}`}>
                        {Math.round(signal.ai_confidence)}%
                      </span>
                    </div>

                    {(() => {
                      const conf = Number(signal.ai_confidence);
                      const rec = conf >= 70 ? 'TAKE' : conf >= 50 ? 'WAIT' : 'SKIP';
                      const recStyles =
                        rec === 'TAKE'
                          ? 'bg-emerald-500/20 border-emerald-500/30 text-emerald-400 border'
                          : rec === 'WAIT'
                          ? 'bg-amber-500/15 border-amber-500/25 text-amber-400 border'
                          : 'bg-rose-500/15 border-rose-500/25 text-rose-400 border';
                      return (
                        <div className="bg-bg-base/40 border border-border-default/45 rounded-lg p-3 flex flex-col items-center justify-center">
                          <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider block mb-1">
                            Recommendation
                          </span>
                          <Badge variant="outline" className={`text-xs font-black px-3 py-0.5 rounded-full ${recStyles}`}>
                            {rec}
                          </Badge>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Summary Text */}
                  {signal.ai_market_summary && (
                    <div className="bg-bg-base/30 border border-border-default/40 p-3 rounded-lg">
                      <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider block mb-1">
                        Summary
                      </span>
                      <p className="text-xs text-text-secondary leading-relaxed font-medium">
                        {signal.ai_market_summary}
                      </p>
                    </div>
                  )}

                  {/* Exit Analysis if Closed Early Exit */}
                  {signal.status === SignalStatus.ClosedEarlyExit && signal.ai_exit_analysis && (
                    <div className="bg-orange-500/5 border border-orange-500/15 p-3 rounded-lg">
                      <span className="text-[9px] text-orange-400 font-bold uppercase tracking-wider block mb-1">
                        Exit Feedback
                      </span>
                      <p className="text-xs text-text-secondary leading-relaxed italic font-medium">
                        {(() => {
                          try {
                            const parsed = JSON.parse(signal.ai_exit_analysis);
                            return parsed.lesson || signal.ai_exit_analysis;
                          } catch {
                            return signal.ai_exit_analysis;
                          }
                        })()}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Notes Section */}
          <Card className="bg-bg-surface border border-border-default shadow-sm overflow-hidden">
            <CardHeader className="pb-3 border-b border-border-default/30 flex flex-row items-center justify-between">
              <CardTitle className="text-xs font-bold text-text-secondary uppercase tracking-wider">
                Human Notes
              </CardTitle>
              {notesSaving === 'saving' && (
                <span className="text-accent-blue flex items-center gap-1 font-mono text-[9px] animate-pulse">
                  <Loader2 className="w-2.5 h-2.5 animate-spin" /> Saving...
                </span>
              )}
              {notesSaving === 'saved' && (
                <span className="text-accent-green flex items-center gap-0.5 font-mono text-[9px]">
                  <Check className="w-2.5 h-2.5" /> Saved
                </span>
              )}
            </CardHeader>
            <CardContent className="pt-4">
              {isViewer ? (
                <div className="text-xs text-text-secondary leading-relaxed min-h-[80px] p-3 bg-bg-base/30 rounded-lg border border-border-default/30 font-medium">
                  {notes || <span className="italic opacity-50">No notes recorded</span>}
                </div>
              ) : (
                <textarea
                  rows={4}
                  placeholder="Enter discretionary trader log details, structural updates, notes..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  onBlur={handleNotesBlur}
                  className="w-full bg-bg-base border border-border-default rounded-xl text-xs text-text-primary px-3.5 py-2.5 focus:border-accent-green focus:outline-none placeholder-text-secondary/50 font-medium"
                />
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
