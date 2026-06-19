'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useStrategies } from '@/hooks/use-strategies';
import {
  useSignals,
  useSignal,
  useUpdateSignalStatus,
  useRecordSignalOutcome,
  useRecordSignalEarlyExit,
  useRecordSignalNotTaken,
  useReanalyzeSignal,
  useManualValidateSignal,
  SignalsFilters,
} from '@/hooks/use-signals';
import {
  Signal,
  SignalStatus,
  SignalOutcome,
  SignalType,
  EarlyExitReason,
  AssetClass,
  SignalExitAnalysis,
  UserRole,
} from '@quant-os/shared-types';
// removed unused canTransitionTo import
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Separator } from '@/components/ui/separator';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { parseISO, isValid, format } from 'date-fns';
import {
  Clock,
  Eye,
  Check,
  X,
  Search,
  SlidersHorizontal,
  Layers,
  Calendar,
  AlertTriangle,
  Sparkles,
  DollarSign,
  TrendingUp,
  Activity,
  CheckCircle2,
  XCircle,
  AlertCircle,
  HelpCircle,
  FileText,
  RotateCcw,
  Sliders,
  ChevronRight,
  Loader2,
  ShieldOff,
  Tag,
  ExternalLink,
} from 'lucide-react';
import { toast } from '@/stores/toast.store';
import { useRole } from '@/hooks/use-role';
import { ProtectedAction } from '@/components/protected-action';
import { SignalMiniChart } from '@/components/charts/signal-mini-chart';

// Color map for status badges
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

const formatRR = (rr: number | null | undefined) => {
  if (rr === undefined || rr === null) return 'N/A';
  return `1:${Number(rr).toFixed(1)}`;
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

const getTypeBadgeStyles = (type: string) => {
  switch (type) {
    case 'backtest':
      return 'bg-zinc-500/10 border-zinc-500/20 text-zinc-400';
    case 'paper':
      return 'bg-accent-blue/15 border-accent-blue/20 text-accent-blue';
    case 'live':
      return 'bg-accent-green/20 border-accent-green/30 text-accent-green font-semibold';
    default:
      return 'bg-zinc-500/10 border-zinc-500/20 text-zinc-400';
  }
};

const isRecentlyTriggered = (triggeredAt: string) => {
  try {
    const diff = Date.now() - new Date(triggeredAt).getTime();
    return diff > 0 && diff < 15000; // Triggered in the last 15 seconds
  } catch {
    return false;
  }
};

interface LiveExitSuggestionsCardProps {
  signalId: string;
  entryPrice: number;
  slPrice: number;
  tpPrice: number;
  pair: string;
  plannedRR: number;
}

function LiveExitSuggestionsCard({
  signalId,
  entryPrice,
  slPrice,
  tpPrice,
  pair,
  plannedRR,
}: LiveExitSuggestionsCardProps) {
  const [liveRData, setLiveRData] = useState<{ current_r: number; current_price: number; last_updated: string } | null>(null);
  const [suggestion, setSuggestion] = useState<{
    available?: boolean;
    reason?: string;
    current_r?: number;
    tp_r?: number;
    suggestion_type?: 'hold_to_tp' | 'partial_exit' | 'exit_now' | 'move_sl_to_be';
    suggested_exit_r?: number | null;
    confidence?: number;
    reasoning?: string;
    historical_basis?: string;
    risk_if_hold?: string;
  } | null>(null);
  const [loadingSuggestion, setLoadingSuggestion] = useState(false);
  const [errorSuggestion, setErrorSuggestion] = useState<string | null>(null);

  // Poll Live R every 30 seconds
  useEffect(() => {
    let active = true;
    const fetchLiveR = async () => {
      try {
        const res = await fetch(`/api/signals/${signalId}/live-r`);
        if (!res.ok) throw new Error('Failed to fetch live R');
        const json = await res.json();
        if (json.success && active) {
          setLiveRData(json.data);
        }
      } catch (err) {
        console.error('Error fetching live R:', err);
      }
    };

    fetchLiveR();
    const interval = setInterval(fetchLiveR, 30000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [signalId]);

  // Fetch AI suggestion
  useEffect(() => {
    let active = true;
    const fetchSuggestion = async () => {
      setLoadingSuggestion(true);
      setErrorSuggestion(null);
      try {
        const res = await fetch(`/api/signals/${signalId}/exit-suggestion`);
        if (!res.ok) throw new Error('Failed to fetch exit suggestion');
        const json = await res.json();
        if (json.success && active) {
          setSuggestion(json.data);
        }
      } catch (err: any) {
        if (active) setErrorSuggestion(err.message || 'Error fetching suggestion');
      } finally {
        if (active) setLoadingSuggestion(false);
      }
    };

    fetchSuggestion();
    return () => {
      active = false;
    };
  }, [signalId]);

  const displayR = liveRData ? liveRData.current_r : 0;
  const displayPrice = liveRData ? liveRData.current_price : entryPrice;
  const isPositive = displayR >= 0;

  const getSuggestionBadgeStyles = (type?: string) => {
    switch (type) {
      case 'exit_now':
        return 'bg-rose-500/25 border-rose-500/35 text-rose-300 font-bold';
      case 'partial_exit':
        return 'bg-amber-500/20 border-amber-500/30 text-amber-300 font-bold';
      case 'move_sl_to_be':
        return 'bg-blue-500/20 border-blue-500/30 text-blue-300 font-bold';
      case 'hold_to_tp':
        return 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300 font-bold';
      default:
        return 'bg-zinc-500/20 border-zinc-500/30 text-zinc-300';
    }
  };

  const getSuggestionLabel = (type?: string) => {
    switch (type) {
      case 'exit_now':
        return 'EXIT NOW 🚨';
      case 'partial_exit':
        return 'PARTIAL EXIT ⚠️';
      case 'move_sl_to_be':
        return 'MOVE SL TO BREAKEVEN 🛡️';
      case 'hold_to_tp':
        return 'HOLD TO TP 🚀';
      default:
        return 'UNKNOWN';
    }
  };

  return (
    <div className="bg-gradient-to-br from-bg-elevated/80 to-bg-elevated/40 border border-indigo-500/25 p-4 rounded-xl space-y-4 shadow-lg relative overflow-hidden">
      {/* Background glow */}
      <div className="absolute -top-12 -right-12 w-24 h-24 bg-indigo-500/10 rounded-full blur-xl pointer-events-none" />

      {/* Live R Tracker Section */}
      <div className="flex items-center justify-between border-b border-border-default/30 pb-3">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-indigo-400 animate-pulse" />
          <span className="text-[10px] font-bold text-indigo-400 uppercase tracking-wider">Live Trade Tracker</span>
        </div>
        <div className="flex items-center gap-1.5 text-[9px] text-text-secondary">
          <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-ping" />
          <span>Live 30s Polling</span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="bg-bg-surface/50 border border-border-default/40 rounded-lg p-3 text-center">
          <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider block mb-0.5">Current R-Level</span>
          <span className={`text-2xl font-black font-mono tracking-tight ${isPositive ? 'text-emerald-400' : 'text-rose-400'}`}>
            {isPositive ? '+' : ''}{displayR.toFixed(2)}R
          </span>
        </div>
        <div className="bg-bg-surface/50 border border-border-default/40 rounded-lg p-3 text-center">
          <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider block mb-0.5">Live Price</span>
          <span className="text-xl font-bold font-mono text-text-primary block mt-0.5">
            {displayPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 5 })}
          </span>
        </div>
      </div>

      {/* Exit Suggestion Section */}
      <div className="border-t border-border-default/30 pt-3 space-y-3">
        <div className="flex items-center gap-1.5">
          <Sparkles className="w-4 h-4 text-indigo-400" />
          <span className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">Predictive Exit Suggestion</span>
        </div>

        {loadingSuggestion && (
          <div className="flex items-center justify-center py-6 gap-2 text-xs text-indigo-400/80 animate-pulse">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Consulting pattern database & AI...</span>
          </div>
        )}

        {!loadingSuggestion && errorSuggestion && (
          <div className="bg-rose-500/10 border border-rose-500/25 p-3 rounded-lg text-center">
            <p className="text-xs text-rose-300 font-medium">Failed to fetch exit suggestion: {errorSuggestion}</p>
          </div>
        )}

        {!loadingSuggestion && !errorSuggestion && suggestion && (
          <>
            {suggestion.available === false ? (
              <div className="bg-bg-surface/60 border border-border-default p-3 rounded-lg flex items-center gap-2">
                <AlertCircle className="w-5 h-5 text-amber-400 shrink-0" />
                <div className="text-xs text-text-secondary leading-normal font-medium">
                  <span className="font-bold text-text-primary block">Insufficient Trade Data</span>
                  {suggestion.reason || 'Need 20+ closed trades for this strategy to activate suggestions.'}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Suggestion + Confidence Row */}
                <div className="flex items-center justify-between gap-3">
                  <Badge variant="outline" className={`text-xs py-1 px-3 border rounded-full ${getSuggestionBadgeStyles(suggestion.suggestion_type)}`}>
                    {getSuggestionLabel(suggestion.suggestion_type)}
                  </Badge>
                  {suggestion.confidence && (
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] text-text-secondary font-semibold">Confidence:</span>
                      <span className="text-xs font-black font-mono text-indigo-300">{suggestion.confidence}%</span>
                    </div>
                  )}
                </div>

                {/* Reasoning */}
                {suggestion.reasoning && (
                  <div className="bg-bg-surface/60 border border-border-default/45 p-3 rounded-lg space-y-1">
                    <span className="text-[9px] text-indigo-300 font-bold uppercase tracking-wider block">AI Reasoning</span>
                    <p className="text-xs text-text-secondary leading-relaxed font-medium">{suggestion.reasoning}</p>
                  </div>
                )}

                {/* Historical Basis */}
                {suggestion.historical_basis && (
                  <div className="bg-indigo-500/5 border border-indigo-500/15 p-3 rounded-lg space-y-1">
                    <span className="text-[9px] text-indigo-400 font-bold uppercase tracking-wider block">Historical Context</span>
                    <p className="text-xs text-text-secondary leading-relaxed font-medium">{suggestion.historical_basis}</p>
                  </div>
                )}

                {/* Risk if Hold */}
                {suggestion.risk_if_hold && (
                  <div className="bg-rose-500/5 border border-rose-500/15 p-3 rounded-lg space-y-1">
                    <span className="text-[9px] text-rose-400/90 font-bold uppercase tracking-wider block">Risk if Hold</span>
                    <p className="text-xs text-text-secondary leading-relaxed font-medium">{suggestion.risk_if_hold}</p>
                  </div>
                )}

                {/* Advisory Disclaimer */}
                <div className="bg-amber-500/10 border border-amber-500/20 p-2.5 rounded-lg flex items-start gap-2 select-none animate-pulse">
                  <AlertTriangle className="w-4 h-4 text-accent-yellow shrink-0 mt-0.5" />
                  <p className="text-[9px] text-accent-yellow leading-tight font-medium">
                    <span className="font-bold">ADVISORY ONLY:</span> This is a pattern-based projection. Discretionary human oversight is required. You must manually execute all outcomes.
                  </p>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function SignalFeedPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isViewer } = useRole();
  // Page filters
  const [selectedStatuses, setSelectedStatuses] = useState<SignalStatus[]>([]);
  const [outcomeFilter, setOutcomeFilter] = useState<string>('ALL');
  const [pairSearch, setPairSearch] = useState('');
  // Allow deep-link filter (e.g. /signals?strategy_id=xxx&type=paper)
  const [strategyFilter, setStrategyFilter] = useState<string>(
    searchParams.get('strategy_id') ?? 'ALL'
  );
  // Type filter — 'ALL' | 'paper' | 'live' | 'backtest'. Initialised from URL.
  const [typeFilter, setTypeFilter] = useState<string>(
    searchParams.get('type') ?? 'ALL'
  );
  const [assetClassFilter, setAssetClassFilter] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Dropdown UI states
  const [isStatusMenuOpen, setIsStatusMenuOpen] = useState(false);
  const statusMenuRef = useRef<HTMLDivElement>(null);

  // Selected signal for Detail Sheet
  const [selectedSignalId, setSelectedSignalId] = useState<string | null>(null);
  const [isSheetOpen, setIsSheetOpen] = useState(false);

  // Forms inside Sheet
  const [activeForm, setActiveForm] = useState<'skip' | 'early_exit' | null>(null);
  
  // Skip Form State
  const [skipReason, setSkipReason] = useState<'chose_skip' | 'missed'>('chose_skip');
  const [skipNotes, setSkipNotes] = useState('');

  // Early Exit Form State
  const [exitPrice, setExitPrice] = useState('');
  const [exitReason, setExitReason] = useState<EarlyExitReason>(EarlyExitReason.discretion);
  const [exitZoneType, setExitZoneType] = useState('FVG');
  const [exitNotes, setExitNotes] = useState('');

  // Notes Autosave State
  const [notesText, setNotesText] = useState('');
  const [notesSaving, setNotesSaving] = useState<'idle' | 'saving' | 'saved'>('idle');

  // Re-analyze cooldown (60s after click)
  const [reanalyzeCooldownUntil, setReanalyzeCooldownUntil] = useState<number | null>(null);

  // Confirmation Modal
  const [confirmation, setConfirmation] = useState<{
    isOpen: boolean;
    title: string;
    description: string;
    onConfirm: () => void;
  } | null>(null);

  // Click outside listener for status dropdown
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (statusMenuRef.current && !statusMenuRef.current.contains(event.target as Node)) {
        setIsStatusMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Fetch Strategy details for filter dropdown
  const { data: strategiesData } = useStrategies({ limit: 100 });
  const strategiesList = strategiesData?.items || [];

  // Build filters for useSignals hook
  const activeFilters = useMemo<SignalsFilters>(() => {
    return {
      status: selectedStatuses.length > 0 ? selectedStatuses : undefined,
      outcome: outcomeFilter !== 'ALL' ? (outcomeFilter as SignalOutcome) : undefined,
      pair: pairSearch.trim() || undefined,
      strategy_id: strategyFilter !== 'ALL' ? strategyFilter : undefined,
      type: typeFilter !== 'ALL' ? typeFilter : undefined,
      asset_class: assetClassFilter !== 'ALL' ? (assetClassFilter as AssetClass) : undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      sort: 'triggered_at:desc',
      limit: 200, // Fetch up to 200 rows for high-density listing and smooth virtualization
    };
  }, [selectedStatuses, outcomeFilter, pairSearch, strategyFilter, typeFilter, assetClassFilter, dateFrom, dateTo]);

  // Query Signals list
  const { data: signalsData, isLoading: isSignalsLoading, refetch: refetchSignals } = useSignals(activeFilters);
  const signalsList = signalsData?.items || [];

  // Query detail for active signal
  const { data: signalDetail, refetch: refetchDetail } = useSignal(selectedSignalId || '');

  // Keep notes textarea in sync with fresh fetched signal details
  useEffect(() => {
    if (signalDetail) {
      setNotesText(signalDetail.human_notes || '');
    }
  }, [signalDetail]);

  // Mutations
  const updateStatusMutation = useUpdateSignalStatus();
  const recordOutcomeMutation = useRecordSignalOutcome();
  const recordEarlyExitMutation = useRecordSignalEarlyExit();
  const recordNotTakenMutation = useRecordSignalNotTaken();
  const reanalyzeSignalMutation = useReanalyzeSignal();
  const manualValidateMutation = useManualValidateSignal();

  const handleClearFilters = () => {
    setSelectedStatuses([]);
    setOutcomeFilter('ALL');
    setPairSearch('');
    setStrategyFilter('ALL');
    setTypeFilter('ALL');
    setAssetClassFilter('ALL');
    setDateFrom('');
    setDateTo('');
  };

  const handleRowClick = (signal: Signal) => {
    setSelectedSignalId(signal.id);
    setIsSheetOpen(true);
    setActiveForm(null);
  };

  const handleStatusToggle = (status: SignalStatus) => {
    setSelectedStatuses((prev) =>
      prev.includes(status) ? prev.filter((s) => s !== status) : [...prev, status]
    );
  };

  // Autoresize / autosave notes on blur
  const handleNotesBlur = async () => {
    if (!selectedSignalId || !signalDetail) return;
    if (notesText === (signalDetail.human_notes || '')) return;

    setNotesSaving('saving');
    try {
      await updateStatusMutation.mutateAsync({
        id: selectedSignalId,
        status: signalDetail.status,
        human_notes: notesText,
      });
      setNotesSaving('saved');
      setTimeout(() => setNotesSaving('idle'), 2000);
      refetchDetail();
      refetchSignals();
    } catch {
      setNotesSaving('idle');
      toast.error('Notes Save Failed', 'Failed to auto-save human notes.');
    }
  };

  // Perform transitions
  const executeStatusTransition = async (targetStatus: SignalStatus) => {
    if (!selectedSignalId) return;

    setConfirmation({
      isOpen: true,
      title: `Confirm Transition to ${targetStatus}`,
      description: `Are you sure you want to transition this signal's status to ${targetStatus}? This will move the trade through the state machine.`,
      onConfirm: async () => {
        try {
          await updateStatusMutation.mutateAsync({
            id: selectedSignalId,
            status: targetStatus,
          });
          toast.success('Status Updated', `Signal status changed to ${targetStatus}`);
          refetchDetail();
          refetchSignals();
          setConfirmation(null);
        } catch (err: unknown) {
          toast.error('Transition Failed', err instanceof Error ? err.message : 'Failed to update status.');
        }
      },
    });
  };

  // Approve action (PendingReview -> Approved)
  const handleApprove = () => {
    executeStatusTransition(SignalStatus.Approved);
  };

  // Reject action (PendingReview -> Rejected)
  const handleReject = () => {
    executeStatusTransition(SignalStatus.Rejected);
  };

  // Mark as Missed directly (PendingReview -> NotTakenMissed)
  const handleMarkAsMissed = () => {
    if (!selectedSignalId) return;

    setConfirmation({
      isOpen: true,
      title: 'Mark as Missed',
      description: 'Are you sure you want to mark this signal as missed? This outcome is FINAL and cannot be undone.',
      onConfirm: async () => {
        try {
          await recordNotTakenMutation.mutateAsync({
            id: selectedSignalId,
            reason: 'missed',
            notes: 'Marked as missed from Review panel.',
          });
          toast.success('Signal Marked Missed', 'Outcome saved successfully.');
          refetchDetail();
          refetchSignals();
          setConfirmation(null);
        } catch (err: unknown) {
          toast.error('Operation Failed', err instanceof Error ? err.message : 'Failed to save outcome.');
        }
      },
    });
  };

  // Execute trade (Approved -> Executed)
  const handleExecuteTrade = () => {
    executeStatusTransition(SignalStatus.Executed);
  };

  // Record outcome buttons (Win / Loss / Breakeven)
  const handleRecordOutcome = (outcome: SignalOutcome) => {
    if (!selectedSignalId || !signalDetail) return;

    let title = '';
    let description = '';
    
    switch (outcome) {
      case SignalOutcome.win:
        title = 'Record Outcome: WIN';
        description = 'Confirming this WIN will calculate risk-reward performance metrics. Outcome recording is FINAL and cannot be undone.';
        break;
      case SignalOutcome.loss:
        title = 'Record Outcome: LOSS';
        description = 'Confirming this LOSS will record performance data. Outcome recording is FINAL and cannot be undone.';
        break;
      case SignalOutcome.breakeven:
        title = 'Record Outcome: BREAKEVEN';
        description = 'Confirming this BREAKEVEN will record outcome. Outcome recording is FINAL and cannot be undone.';
        break;
    }

    setConfirmation({
      isOpen: true,
      title,
      description,
      onConfirm: async () => {
        try {
          // Assume close price is tp_price for win, sl_price for loss, entry_price for breakeven as baseline
          let close_price = signalDetail.entry_price;
          if (outcome === SignalOutcome.win) close_price = signalDetail.tp_price;
          if (outcome === SignalOutcome.loss) close_price = signalDetail.sl_price;

          await recordOutcomeMutation.mutateAsync({
            id: selectedSignalId,
            outcome,
            close_price,
            human_notes: notesText || null,
          });
          toast.success('Outcome Recorded', `Trade outcome recorded as ${outcome.toUpperCase()}.`);
          refetchDetail();
          refetchSignals();
          setConfirmation(null);
        } catch (err: unknown) {
          toast.error('Outcome Save Failed', err instanceof Error ? err.message : 'Failed to save trade outcome.');
        }
      },
    });
  };

  // Submit Skip Form
  const handleSkipConfirm = async () => {
    if (!selectedSignalId) return;
    try {
      await recordNotTakenMutation.mutateAsync({
        id: selectedSignalId,
        reason: skipReason,
        notes: skipNotes,
      });
      toast.success('Signal Not Taken Recorded', `Recorded skip reason: ${skipReason}`);
      setActiveForm(null);
      setSkipNotes('');
      refetchDetail();
      refetchSignals();
    } catch (err: unknown) {
      toast.error('Failed to Record Skip', err instanceof Error ? err.message : 'Error occurred.');
    }
  };

  // Submit Early Exit Form
  const handleEarlyExitConfirm = async () => {
    if (!selectedSignalId || !exitPrice) {
      toast.warning('Price Required', 'Please enter a valid early exit price.');
      return;
    }
    const priceNum = parseFloat(exitPrice);
    if (isNaN(priceNum) || priceNum <= 0) {
      toast.warning('Invalid Price', 'Please enter a positive numeric exit price.');
      return;
    }

    setConfirmation({
      isOpen: true,
      title: 'Confirm Early Exit',
      description: 'Recording an early exit will compute actual risk-reward performance. Outcome recording is FINAL and cannot be undone.',
      onConfirm: async () => {
        try {
          await recordEarlyExitMutation.mutateAsync({
            id: selectedSignalId,
            exit_price: priceNum,
            reason: exitReason,
            zone_type: exitZoneType,
            human_notes: exitNotes || null,
          });
          toast.success('Early Exit Recorded', `Signal exited early at ${priceNum}.`);
          setActiveForm(null);
          setExitPrice('');
          setExitNotes('');
          refetchDetail();
          refetchSignals();
          setConfirmation(null);
        } catch (err: unknown) {
          toast.error('Failed to Record Early Exit', err instanceof Error ? err.message : 'Error occurred.');
        }
      },
    });
  };

  // Formatting date string
  const formatDate = (dateStr: string) => {
    try {
      const date = parseISO(dateStr);
      if (!isValid(date)) return 'N/A';
      return format(date, 'MM/dd HH:mm:ss');
    } catch {
      return 'N/A';
    }
  };

  // Virtualized Scroll implementation for Signals list
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [containerHeight, setContainerHeight] = useState(600);

  useEffect(() => {
    if (tableContainerRef.current) {
      setContainerHeight(tableContainerRef.current.clientHeight || 600);
    }
  }, [signalsList]);

  const handleTableScroll = (e: React.UIEvent<HTMLDivElement>) => {
    setScrollTop(e.currentTarget.scrollTop);
  };

  const rowHeight = 58;
  const isVirtualized = signalsList.length > 100;
  const totalHeight = signalsList.length * rowHeight;
  const visibleRows = Math.ceil(containerHeight / rowHeight) + 4;
  const startIndex = isVirtualized ? Math.max(0, Math.floor(scrollTop / rowHeight) - 2) : 0;
  const endIndex = isVirtualized ? Math.min(signalsList.length, startIndex + visibleRows) : signalsList.length;

  const visibleSignals = useMemo(() => {
    return signalsList.slice(startIndex, endIndex);
  }, [signalsList, startIndex, endIndex]);

  const offsetY = startIndex * rowHeight;

  return (
    <div className="space-y-6">
      {/* HEADER SECTION */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-text-primary flex items-center gap-3">
            <Activity className="w-8 h-8 text-accent-green animate-pulse" />
            Signal Feed
          </h1>
          <p className="text-sm text-text-secondary mt-1">
            Real-time scanner detections, AI reviews, and final human trading actions.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            onClick={() => refetchSignals()}
            variant="outline"
            className="border-border-default hover:bg-bg-elevated text-text-primary flex items-center gap-1.5"
          >
            <RotateCcw className="w-4 h-4" />
            Refresh Feed
          </Button>
        </div>
      </div>

      {/* FILTER BAR */}
      <div className="p-4 rounded-xl border border-border-default bg-bg-surface flex flex-col gap-4 shadow-sm shadow-black/10">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {/* Pair Search */}
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4.5 w-4.5 text-text-secondary" />
            <Input
              placeholder="Search pair..."
              value={pairSearch}
              onChange={(e) => setPairSearch(e.target.value)}
              className="pl-9 bg-bg-elevated border-border-default focus:border-accent-green text-text-primary h-9.5 text-xs"
            />
          </div>

          {/* Status Multi-select Trigger */}
          <div className="relative" ref={statusMenuRef}>
            <button
              type="button"
              onClick={() => setIsStatusMenuOpen(!isStatusMenuOpen)}
              className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium bg-bg-elevated border border-border-default hover:border-accent-green rounded-lg text-text-primary h-9.5 transition-all"
            >
              <div className="flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-text-secondary" />
                <span>
                  Statuses:{' '}
                  {selectedStatuses.length === 0
                    ? 'All'
                    : `${selectedStatuses.length} selected`}
                </span>
              </div>
              <ChevronRight className={`w-3.5 h-3.5 text-text-secondary transition-transform duration-200 ${isStatusMenuOpen ? 'rotate-90' : ''}`} />
            </button>

            {/* Custom Multi-select List */}
            {isStatusMenuOpen && (
              <div className="absolute left-0 mt-1.5 w-64 z-20 bg-bg-surface border border-border-default rounded-lg shadow-xl p-2.5 space-y-2 max-h-80 overflow-y-auto">
                <div className="flex justify-between items-center pb-1.5 border-b border-border-default text-[10px]">
                  <span className="text-text-secondary font-bold uppercase tracking-wider">Select status</span>
                  <button
                    onClick={() => setSelectedStatuses([])}
                    className="text-accent-blue hover:underline font-medium"
                  >
                    Clear All
                  </button>
                </div>
                <div className="space-y-1">
                  {Object.values(SignalStatus).map((status) => {
                    const isSelected = selectedStatuses.includes(status);
                    const styles = getSignalStatusStyles(status);
                    return (
                      <button
                        key={status}
                        onClick={() => handleStatusToggle(status)}
                        className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-xs text-left transition-colors hover:bg-bg-elevated ${
                          isSelected ? 'bg-bg-elevated text-text-primary' : 'text-text-secondary'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span className={`w-2 h-2 rounded-full ${styles.dot}`} />
                          <span className="font-medium text-xs">{status}</span>
                        </div>
                        {isSelected && <Check className="w-3.5 h-3.5 text-accent-green" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Outcome Filter */}
          <div>
            <Select value={outcomeFilter} onValueChange={setOutcomeFilter}>
              <SelectTrigger className="bg-bg-elevated border-border-default text-text-primary h-9.5 text-xs font-medium">
                <div className="flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-text-secondary" />
                  <SelectValue placeholder="Outcome" />
                </div>
              </SelectTrigger>
              <SelectContent className="bg-bg-surface border-border-default text-text-primary">
                <SelectItem value="ALL" className="text-xs">All Outcomes</SelectItem>
                {Object.values(SignalOutcome).map((outcome) => (
                  <SelectItem key={outcome} value={outcome} className="text-xs capitalize">
                    {outcome.replace('_', ' ')}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Strategy Dropdown */}
          <div>
            <Select value={strategyFilter} onValueChange={setStrategyFilter}>
              <SelectTrigger className="bg-bg-elevated border-border-default text-text-primary h-9.5 text-xs font-medium">
                <div className="flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-text-secondary animate-pulse" />
                  <SelectValue placeholder="Strategy" />
                </div>
              </SelectTrigger>
              <SelectContent className="bg-bg-surface border-border-default text-text-primary max-h-60">
                <SelectItem value="ALL" className="text-xs">All Strategies</SelectItem>
                {strategiesList.map((strat) => (
                  <SelectItem key={strat.id} value={strat.id} className="text-xs">
                    {strat.name} (V{strat.version})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Asset Class Filter */}
          <div>
            <Select value={assetClassFilter} onValueChange={setAssetClassFilter}>
              <SelectTrigger className="bg-bg-elevated border-border-default text-text-primary h-9.5 text-xs font-medium">
                <div className="flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-text-secondary" />
                  <SelectValue placeholder="Asset Class" />
                </div>
              </SelectTrigger>
              <SelectContent className="bg-bg-surface border-border-default text-text-primary">
                <SelectItem value="ALL" className="text-xs">All Asset Classes</SelectItem>
                {Object.values(AssetClass).map((ac) => (
                  <SelectItem key={ac} value={ac} className="text-xs capitalize">
                    {ac}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Type Filter (Paper / Live / Backtest) */}
          <div>
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger className="bg-bg-elevated border-border-default text-text-primary h-9.5 text-xs font-medium">
                <div className="flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-text-secondary" />
                  <SelectValue placeholder="Type" />
                </div>
              </SelectTrigger>
              <SelectContent className="bg-bg-surface border-border-default text-text-primary">
                <SelectItem value="ALL" className="text-xs">All Types</SelectItem>
                <SelectItem value="paper" className="text-xs uppercase font-semibold">Paper</SelectItem>
                <SelectItem value="live" className="text-xs uppercase font-semibold">Live</SelectItem>
                <SelectItem value="backtest" className="text-xs uppercase font-semibold">Backtest</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Date Picker trigger / Clear Button */}
          <div className="flex items-center justify-end">
            {(selectedStatuses.length > 0 ||
              outcomeFilter !== 'ALL' ||
              pairSearch ||
              strategyFilter !== 'ALL' ||
              typeFilter !== 'ALL' ||
              assetClassFilter !== 'ALL' ||
              dateFrom ||
              dateTo) && (
              <Button
                variant="ghost"
                onClick={handleClearFilters}
                className="w-full text-text-secondary hover:text-rose-400 hover:bg-rose-500/10 flex items-center justify-center gap-1 text-xs h-9.5"
              >
                <X className="w-3.5 h-3.5" /> Clear Filters
              </Button>
            )}
          </div>
        </div>

        {/* Date Ranges */}
        <div className="flex flex-col sm:flex-row items-center gap-3 pt-1 border-t border-border-default/40">
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <span className="text-[10px] text-text-secondary font-bold uppercase whitespace-nowrap">Date Triggered</span>
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="bg-bg-elevated border border-border-default text-text-primary text-xs rounded-lg px-2.5 py-1.5 focus:border-accent-green focus:outline-none"
              />
              <span className="text-text-secondary text-xs">to</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="bg-bg-elevated border border-border-default text-text-primary text-xs rounded-lg px-2.5 py-1.5 focus:border-accent-green focus:outline-none"
              />
            </div>
          </div>
        </div>
      </div>

      {/* SIGNAL TABLE SECTION */}
      {isSignalsLoading ? (
        <div className="p-1 gap-4 flex flex-col">
          {[...Array(6)].map((_, idx) => (
            <Skeleton key={idx} className="h-14 w-full bg-bg-surface/50 border border-border-default rounded-xl" />
          ))}
        </div>
      ) : signalsList.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-12 rounded-2xl border border-dashed border-border-default bg-bg-surface/30 text-center min-h-[350px]">
          <div className="w-14 h-14 rounded-full bg-bg-elevated border border-border-default flex items-center justify-center mb-4">
            <AlertCircle className="w-7 h-7 text-text-secondary animate-bounce" />
          </div>
          <h3 className="text-lg font-bold text-text-primary">No signals found</h3>
          <p className="text-sm text-text-secondary max-w-sm mt-1 mb-6">
            No signals match the current filters. Adjust your query or wait for scanner to generate signals.
          </p>
          <Button
            onClick={handleClearFilters}
            className="bg-accent-green hover:bg-accent-green/90 text-bg-base font-semibold shadow-md shadow-accent-green/15"
          >
            Clear Filters
          </Button>
        </div>
      ) : (
        <div className="rounded-xl border border-border-default bg-bg-surface overflow-hidden shadow-md">
          {/* Table Header */}
          <div className="flex items-center px-4 py-3 bg-bg-elevated border-b border-border-default text-[10px] font-bold text-text-secondary uppercase tracking-wider select-none">
            <div className="w-[120px]">Time</div>
            <div className="w-[100px]">Pair</div>
            <div className="w-[90px]">Type</div>
            <div className="w-[90px]">RR (Planned)</div>
            <div className="w-[140px]">Status</div>
            <div className="w-[120px]">Outcome</div>
            <div className="w-[80px]">AI Conf</div>
            <div className="w-[90px]">Session</div>
            <div className="flex-1 min-w-[120px] text-right">Actions</div>
          </div>

          {/* Table Body (with virtualization wrapper if > 100 rows) */}
          <div
            ref={tableContainerRef}
            onScroll={handleTableScroll}
            className="overflow-y-auto"
            style={{ maxHeight: '600px', height: isVirtualized ? '600px' : 'auto' }}
          >
            <div
              style={{
                height: isVirtualized ? `${totalHeight}px` : 'auto',
                position: 'relative',
              }}
            >
              <div
                style={{
                  transform: isVirtualized ? `translateY(${offsetY}px)` : 'none',
                  position: isVirtualized ? 'absolute' : 'relative',
                  left: 0,
                  right: 0,
                }}
              >
                {visibleSignals.map((signal) => {
                  const isNew = isRecentlyTriggered(signal.triggered_at);
                  const isExpired = signal.status === SignalStatus.Expired;
                  const isPaper = signal.type === 'paper';
                  const statusStyles = getSignalStatusStyles(signal.status);

                  return (
                    <div
                      key={signal.id}
                      onClick={() => handleRowClick(signal)}
                      style={{ height: `${rowHeight}px` }}
                      className={`flex items-center px-4 border-b border-border-default/50 hover:bg-bg-elevated/40 transition-all duration-300 cursor-pointer text-xs select-none ${
                        isNew ? 'border-l-2 border-l-accent-green bg-accent-green/5 animate-pulse' : ''
                      } ${isExpired ? 'opacity-60 saturate-50 hover:opacity-100 hover:saturate-100' : ''} ${
                        isPaper && !isNew ? 'border-l-2 border-l-accent-blue/40 bg-accent-blue/[0.02]' : ''
                      }`}
                    >
                      {/* Time */}
                      <div className="w-[120px] font-mono text-text-secondary flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-text-secondary/70" />
                        {formatDate(signal.triggered_at)}
                      </div>

                      {/* Pair */}
                      <div className="w-[100px] font-bold text-text-primary tracking-tight">
                        {signal.pair}
                      </div>

                      {/* Type */}
                      <div className="w-[90px]">
                        <Badge
                          variant="outline"
                          className={`text-[10px] py-0.5 px-2 uppercase tracking-wider font-bold rounded ${getTypeBadgeStyles(
                            signal.type
                          )}`}
                        >
                          {signal.type}
                        </Badge>
                      </div>

                      {/* RR planned */}
                      <div className={`w-[90px] font-mono ${getRRColor(signal.planned_rr)}`}>
                        {formatRR(signal.planned_rr)}
                      </div>

                      {/* Status */}
                      <div className="w-[140px]">
                        <Badge
                          variant="outline"
                          className={`text-[10px] py-0.5 px-2 rounded-full border flex items-center gap-1.5 w-fit ${statusStyles.bg} ${statusStyles.border} ${statusStyles.text}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${statusStyles.dot}`} />
                          {signal.status}
                        </Badge>
                      </div>

                      {/* Outcome */}
                      <div className="w-[120px]">
                        {signal.outcome ? (
                          <Badge
                            variant="outline"
                            className={`text-[10px] py-0.5 px-2 rounded capitalize font-medium ${getOutcomeBadgeStyles(
                              signal.outcome
                            )}`}
                          >
                            {signal.outcome.replace('_', ' ')}
                          </Badge>
                        ) : (
                          <span className="text-text-secondary/50">—</span>
                        )}
                      </div>

                      {/* AI Conf */}
                      <div className={`w-[80px] font-mono font-bold ${getAIConfColor(signal.ai_confidence)}`}>
                        {signal.ai_confidence !== null && signal.ai_confidence !== undefined
                          ? `${Math.round(signal.ai_confidence)}%`
                          : 'N/A'}
                      </div>

                      {/* Session */}
                      <div className="w-[90px] text-text-secondary capitalize font-medium">
                        {signal.session}
                      </div>

                      {/* Actions */}
                      <div className="flex-1 min-w-[120px] flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                        {(signal.status === SignalStatus.Generated ||
                          signal.status === SignalStatus.AIAnalyzed ||
                          signal.status === SignalStatus.PendingReview) && (
                          <Button
                            size="sm"
                            className="bg-accent-blue/15 hover:bg-accent-blue/30 border border-accent-blue/20 text-accent-blue font-semibold text-[10px] h-7 px-2.5 rounded"
                            onClick={() => handleRowClick(signal)}
                          >
                            Review
                          </Button>
                        )}

                        {signal.status === SignalStatus.Executed && (
                          <Button
                            size="sm"
                            className="bg-accent-green/15 hover:bg-accent-green/30 border border-accent-green/20 text-accent-green font-semibold text-[10px] h-7 px-2.5 rounded"
                            onClick={() => handleRowClick(signal)}
                          >
                            Outcome
                          </Button>
                        )}

                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-text-secondary hover:text-text-primary hover:bg-bg-elevated"
                          onClick={() => handleRowClick(signal)}
                          title="View quick details"
                        >
                          <Eye className="w-4 h-4" />
                        </Button>

                        <Link href={`/signals/${signal.id}`}>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-text-secondary hover:text-text-primary hover:bg-bg-elevated"
                            title="Open full page details"
                          >
                            <ExternalLink className="w-4 h-4" />
                          </Button>
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SIGNAL DETAIL PANEL (SHEET) */}
      <Sheet open={isSheetOpen} onOpenChange={setIsSheetOpen}>
        <SheetContent className="bg-bg-surface border-border-default overflow-y-auto w-full sm:max-w-[480px] p-6 text-text-primary shadow-2xl flex flex-col justify-between">
          <div>
            {/* Sheet Header */}
            {signalDetail && (
              <SheetHeader className="space-y-1 mb-5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <SheetTitle className="text-xl font-extrabold tracking-tight text-text-primary">
                      {signalDetail.pair}
                    </SheetTitle>
                    <Badge
                      variant="outline"
                      className={`text-[10px] py-0.5 px-2 uppercase tracking-wider font-bold rounded ${getTypeBadgeStyles(
                        signalDetail.type
                      )}`}
                    >
                      {signalDetail.type}
                    </Badge>
                  </div>
                  
                  <Badge
                    variant="outline"
                    className={`text-[10px] py-0.5 px-2.5 rounded-full border flex items-center gap-1.5 ${
                      getSignalStatusStyles(signalDetail.status).bg
                    } ${getSignalStatusStyles(signalDetail.status).border} ${
                      getSignalStatusStyles(signalDetail.status).text
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${getSignalStatusStyles(signalDetail.status).dot}`} />
                    {signalDetail.status}
                  </Badge>
                </div>
                <SheetDescription className="text-xs text-text-secondary flex items-center gap-1 font-mono">
                  <Calendar className="w-3.5 h-3.5" />
                  Triggered: {formatDate(signalDetail.triggered_at)}
                </SheetDescription>
              </SheetHeader>
            )}

            {/* View Only banner for viewers */}
            {isViewer && signalDetail && (
              <div className="mx-0 mb-4 flex items-center gap-2 px-4 py-2.5 bg-accent-orange/10 border border-accent-orange/20 rounded-lg">
                <ShieldOff className="w-4 h-4 text-accent-orange flex-shrink-0" />
                <span className="text-xs text-accent-orange font-medium">View Only Mode — Contact admin to take actions</span>
              </div>
            )}

            {!signalDetail ? (
              <div className="space-y-4 pt-6">
                <Skeleton className="h-6 w-3/4 bg-bg-elevated" />
                <Skeleton className="h-16 w-full bg-bg-elevated" />
                <Skeleton className="h-24 w-full bg-bg-elevated" />
              </div>
            ) : (
              <div className="space-y-6">
                <Separator className="border-border-default/50" />

                {/* PRICE BLOCK */}
                <div className="bg-bg-elevated/40 border border-border-default/50 p-4 rounded-xl space-y-3">
                  <div className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">Price levels</div>
                  <div className="flex items-center justify-between text-center gap-2">
                    <div className="flex-1 bg-rose-500/10 border border-rose-500/25 p-2 rounded-lg">
                      <span className="text-[9px] text-rose-400 font-bold uppercase tracking-wider block">Stop Loss</span>
                      <span className="text-sm font-mono font-bold text-rose-300 mt-0.5 block">
                        {Number(signalDetail.sl_price).toLocaleString()}
                      </span>
                    </div>

                    <div className="flex-1 bg-accent-green/10 border border-accent-green/25 p-2 rounded-lg">
                      <span className="text-[9px] text-accent-green font-bold uppercase tracking-wider block">Entry</span>
                      <span className="text-sm font-mono font-bold text-accent-green mt-0.5 block">
                        {Number(signalDetail.entry_price).toLocaleString()}
                      </span>
                    </div>

                    <div className="flex-1 bg-accent-green/20 border border-accent-green/30 p-2 rounded-lg">
                      <span className="text-[9px] text-emerald-400 font-bold uppercase tracking-wider block">Take Profit</span>
                      <span className="text-sm font-mono font-bold text-emerald-300 mt-0.5 block">
                        {Number(signalDetail.tp_price).toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>

                {/* CHART PREVIEW */}
                <div className="bg-bg-elevated/40 border border-border-default/50 p-4 rounded-xl">
                  <SignalMiniChart signal={signalDetail} />
                </div>

                {/* LIVE R & AI EXIT SUGGESTIONS */}
                {signalDetail.status === SignalStatus.Executed && (
                  <LiveExitSuggestionsCard
                    signalId={signalDetail.id}
                    entryPrice={Number(signalDetail.entry_price)}
                    slPrice={Number(signalDetail.sl_price)}
                    tpPrice={Number(signalDetail.tp_price)}
                    pair={signalDetail.pair}
                    plannedRR={Number(signalDetail.planned_rr)}
                  />
                )}

                {/* RR BLOCK */}
                <div className="flex items-center gap-3">
                  <div className="flex-1 bg-bg-elevated/40 border border-border-default/50 p-3.5 rounded-xl text-center space-y-0.5">
                    <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block">Planned RR</span>
                    <span className={`text-2xl font-black font-mono ${getRRColor(signalDetail.planned_rr)}`}>
                      {formatRR(signalDetail.planned_rr)}
                    </span>
                  </div>

                  <div className="flex-1 bg-bg-elevated/40 border border-border-default/50 p-3.5 rounded-xl text-center space-y-0.5">
                    <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block">Actual RR</span>
                    {signalDetail.actual_rr !== null && signalDetail.actual_rr !== undefined ? (
                      <span className={`text-2xl font-black font-mono ${getRRColor(signalDetail.actual_rr)}`}>
                        {formatRR(signalDetail.actual_rr)}
                      </span>
                    ) : (
                      <span className="text-lg text-text-secondary/50 font-bold mt-1.5 block">—</span>
                    )}
                  </div>
                </div>

                {/* META INFO */}
                <div className="space-y-2">
                  <div className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">Signal metadata</div>
                  <div className="grid grid-cols-2 gap-2.5 text-xs bg-bg-elevated/30 p-3.5 rounded-xl border border-border-default/50">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-text-secondary text-[10px]">Session</span>
                      <span className="font-semibold text-text-primary capitalize">{signalDetail.session}</span>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <span className="text-text-secondary text-[10px]">Asset Class</span>
                      <span className="font-semibold text-text-primary capitalize">{signalDetail.asset_class}</span>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <span className="text-text-secondary text-[10px]">Market Regime</span>
                      <span className="font-semibold text-text-primary capitalize">{signalDetail.market_regime || 'Neutral / Range'}</span>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <span className="text-text-secondary text-[10px]">HTF Bias</span>
                      <span className="font-semibold text-text-primary uppercase">{signalDetail.htf_bias || 'N/A'}</span>
                    </div>
                    <div className="flex flex-col gap-0.5 col-span-2 mt-1 border-t border-border-default/30 pt-2">
                      <span className="text-text-secondary text-[10px]">News Impact</span>
                      <span className="font-semibold text-text-primary flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-accent-orange" />
                        {signalDetail.news_impact_level || 'None Detected'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* AI SECTION */}
                <div className="bg-bg-elevated/40 border border-indigo-500/20 p-4 rounded-xl space-y-3">
                  {/* Header row */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold text-indigo-400 uppercase tracking-wider">
                      <Sparkles className="w-4 h-4 text-indigo-400" />
                      AI Analysis
                    </div>
                    {/* Re-analyze button — only for pending signals */}
                    {(signalDetail.status === SignalStatus.Generated ||
                      signalDetail.status === SignalStatus.AIAnalyzed ||
                      signalDetail.status === SignalStatus.PendingReview) && (
                      <ProtectedAction roles={[UserRole.Admin, UserRole.Editor]}>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={
                            reanalyzeSignalMutation.isPending ||
                            (reanalyzeCooldownUntil !== null && Date.now() < reanalyzeCooldownUntil)
                          }
                          onClick={async () => {
                            if (!selectedSignalId) return;
                            try {
                              await reanalyzeSignalMutation.mutateAsync({ id: selectedSignalId });
                              setReanalyzeCooldownUntil(Date.now() + 60_000);
                              toast.info('Re-analysis Queued', 'AI analysis job has been queued.');
                              setTimeout(() => setReanalyzeCooldownUntil(null), 60_000);
                            } catch {
                              toast.error('Re-analyze Failed', 'Could not queue AI analysis.');
                            }
                          }}
                          className="h-6 px-2 text-[10px] border-indigo-500/30 text-indigo-400 hover:bg-indigo-500/10 disabled:opacity-40"
                        >
                          {reanalyzeSignalMutation.isPending ? (
                            <span className="flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Queuing…</span>
                          ) : (
                            'Re-analyze'
                          )}
                        </Button>
                      </ProtectedAction>
                    )}
                  </div>

                  {/* Loading state: AI not done yet */}
                  {signalDetail.status === SignalStatus.Generated && (
                    <div className="space-y-2 animate-pulse">
                      <div className="flex items-center gap-2 text-xs text-indigo-400/70">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>AI analysis in progress…</span>
                      </div>
                      <Skeleton className="h-3 w-full bg-indigo-500/10" />
                      <Skeleton className="h-3 w-4/5 bg-indigo-500/10" />
                    </div>
                  )}

                  {/* Unavailable state */}
                  {signalDetail.status !== SignalStatus.Generated &&
                    signalDetail.ai_confidence === null &&
                    signalDetail.ai_market_summary === null && (
                    <p className="text-xs text-text-secondary/50 italic">AI analysis unavailable</p>
                  )}

                  {/* Full AI results */}
                  {signalDetail.ai_confidence !== null && signalDetail.ai_confidence !== undefined && (
                    <div className="space-y-3">
                      {/* Confidence + Recommendation row */}
                      <div className="flex items-center gap-3">
                        {/* Confidence score */}
                        <div className="flex-1 bg-bg-surface/60 border border-border-default/40 rounded-lg p-3 text-center">
                          <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider block mb-0.5">Confidence</span>
                          <span className={`text-3xl font-black font-mono ${getAIConfColor(signalDetail.ai_confidence)}`}>
                            {Math.round(signalDetail.ai_confidence)}%
                          </span>
                        </div>

                        {/* Recommendation badge */}
                        {signalDetail.ai_market_summary && (() => {
                          // Parse recommendation from summary — worker stores it via the result
                          // We derive it from the signal's ai_confidence as a proxy if not stored separately
                          const conf = Number(signalDetail.ai_confidence);
                          const rec = conf >= 70 ? 'TAKE' : conf >= 50 ? 'WAIT' : 'SKIP';
                          const recStyles =
                            rec === 'TAKE'
                              ? 'bg-emerald-500/20 border-emerald-500/30 text-emerald-400'
                              : rec === 'WAIT'
                              ? 'bg-amber-500/15 border-amber-500/25 text-amber-400'
                              : 'bg-rose-500/15 border-rose-500/25 text-rose-400';
                          return (
                            <div className="flex-1 bg-bg-surface/60 border border-border-default/40 rounded-lg p-3 text-center">
                              <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider block mb-1">Recommendation</span>
                              <Badge
                                variant="outline"
                                className={`text-sm font-black px-3 py-0.5 rounded-full border ${recStyles}`}
                              >
                                {rec}
                              </Badge>
                            </div>
                          );
                        })()}
                      </div>

                      {/* AI Summary */}
                      {signalDetail.ai_market_summary &&
                        signalDetail.ai_market_summary !== 'AI analysis unavailable' && (
                        <div className="bg-bg-surface/50 border border-border-default/30 p-3 rounded-lg">
                          <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider block mb-1.5">AI Summary</span>
                          <p className="text-xs text-text-secondary leading-relaxed font-medium">
                            {signalDetail.ai_market_summary}
                          </p>
                        </div>
                      )}

                      {/* Advisory disclaimer */}
                      <p className="text-[9px] text-text-secondary/50 italic text-center">
                        AI is advisory only — all trading decisions are yours.
                      </p>
                    </div>
                  )}

                  {/* Unavailable summary text */}
                  {signalDetail.ai_market_summary === 'AI analysis unavailable' && (
                    <p className="text-xs text-text-secondary/50 italic">AI analysis unavailable</p>
                  )}
                </div>

                {/* POST-TRADE ANALYSIS SECTION — only for ClosedEarlyExit signals */}
                {signalDetail.status === SignalStatus.ClosedEarlyExit && (() => {
                  const exitAnalysis = (signalDetail as Signal & { exitAnalysis?: SignalExitAnalysis }).exitAnalysis;

                  // Parse exit quality from ai_exit_analysis stored on signal
                  const rawAnalysis = signalDetail.ai_exit_analysis;
                  let exitQuality: 'excellent' | 'good' | 'neutral' | 'poor' | 'mistake' | null = null;
                  let lesson = '';
                  let patternMatch: string | null = null;

                  if (rawAnalysis && rawAnalysis !== 'AI_ENABLED is set to false.') {
                    try {
                      const parsed = JSON.parse(rawAnalysis);
                      exitQuality = parsed.exit_quality ?? null;
                      lesson = parsed.lesson ?? '';
                      patternMatch = parsed.pattern_match ?? null;
                    } catch {
                      if (rawAnalysis.toLowerCase().includes('excellent')) exitQuality = 'excellent';
                      else if (rawAnalysis.toLowerCase().includes('good exit')) exitQuality = 'good';
                      else if (rawAnalysis.toLowerCase().includes('mistake')) exitQuality = 'mistake';
                      else if (rawAnalysis.toLowerCase().includes('poor')) exitQuality = 'poor';
                      else exitQuality = 'neutral';
                    }
                  }

                  const qualityStyles: Record<string, { bg: string; border: string; text: string; dot: string }> = {
                    excellent: { bg: 'bg-emerald-500/15', border: 'border-emerald-500/30', text: 'text-emerald-400', dot: 'bg-emerald-400' },
                    good:      { bg: 'bg-emerald-500/10', border: 'border-emerald-500/20', text: 'text-emerald-400', dot: 'bg-emerald-400' },
                    neutral:   { bg: 'bg-amber-500/10',   border: 'border-amber-500/20',   text: 'text-amber-400',   dot: 'bg-amber-400'   },
                    poor:      { bg: 'bg-rose-500/10',    border: 'border-rose-500/20',     text: 'text-rose-400',    dot: 'bg-rose-400'    },
                    mistake:   { bg: 'bg-rose-500/15',    border: 'border-rose-500/30',     text: 'text-rose-400',    dot: 'bg-rose-400'    },
                  };
                  const qStyle = (exitQuality ? qualityStyles[exitQuality] : undefined) ?? qualityStyles['neutral']!;

                  // Determine validation state
                  const isValidated = signalDetail.exit_validated !== null && signalDetail.exit_validated !== undefined;
                  const isInconclusive = signalDetail.exit_validated === null || signalDetail.exit_validated === undefined;

                  return (
                    <div className="bg-bg-elevated/40 border border-orange-500/20 p-4 rounded-xl space-y-3">
                      {/* Header */}
                      <div className="flex items-center gap-1.5 text-[10px] font-bold text-orange-400 uppercase tracking-wider">
                        <TrendingUp className="w-4 h-4 text-orange-400" />
                        Post-Trade Analysis
                      </div>

                      {/* VALIDATION STATUS */}
                      <div className="bg-bg-surface/50 border border-border-default/40 p-3 rounded-lg space-y-2">
                        <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block">Validation Status</span>
                        {isValidated ? (
                          signalDetail.exit_validated === true ? (
                            <div className="flex items-center gap-2">
                              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                              <span className="text-sm font-bold text-emerald-400">Exit was CORRECT ✓</span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                              <span className="text-sm font-bold text-rose-400">Exit was INCORRECT ✗</span>
                            </div>
                          )
                        ) : (
                          <div className="flex items-center gap-2">
                            <HelpCircle className="w-4 h-4 text-text-secondary/60 shrink-0" />
                            <span className="text-sm font-medium text-text-secondary/70">Validation Pending...</span>
                          </div>
                        )}
                        {signalDetail.exit_validation_reason && (
                          <p className="text-[10px] text-text-secondary/60 leading-relaxed italic">
                            {signalDetail.exit_validation_reason}
                          </p>
                        )}
                      </div>

                      {/* Exit Quality Badge */}
                      {exitQuality ? (
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider">Exit Quality</span>
                          <Badge
                            variant="outline"
                            className={`text-xs py-0.5 px-2.5 rounded-full border flex items-center gap-1.5 capitalize ${qStyle.bg} ${qStyle.border} ${qStyle.text}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${qStyle.dot}`} />
                            {exitQuality}
                          </Badge>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 text-xs text-text-secondary/50 animate-pulse">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>AI exit analysis pending…</span>
                        </div>
                      )}

                      {/* Lesson Card */}
                      {lesson && (
                        <div className="bg-bg-surface/60 border border-orange-500/15 p-3 rounded-lg">
                          <span className="text-[9px] text-text-secondary font-bold uppercase tracking-wider block mb-1">Key Lesson</span>
                          <p className="text-xs text-text-secondary leading-relaxed italic font-medium">
                            {lesson}
                          </p>
                        </div>
                      )}

                      {/* Pattern Match */}
                      {patternMatch && (
                        <div className="bg-indigo-500/10 border border-indigo-500/20 p-2.5 rounded-lg">
                          <span className="text-[9px] text-indigo-400 font-bold uppercase tracking-wider block mb-0.5">Pattern Match</span>
                          <p className="text-xs text-indigo-300 font-medium">{patternMatch}</p>
                        </div>
                      )}

                      {/* Validation Data from signal_exit_analysis */}
                      {exitAnalysis && (
                        <div className="grid grid-cols-2 gap-2 text-xs bg-bg-surface/40 p-3 rounded-lg border border-border-default/40">
                          <div className="flex flex-col gap-0.5">
                            <span className="text-text-secondary text-[10px]">Price Hit TP After?</span>
                            <span className={`font-bold ${exitAnalysis.price_hit_tp_after ? 'text-rose-400' : 'text-emerald-400'}`}>
                              {exitAnalysis.price_hit_tp_after ? 'Yes — left money' : 'No — good exit'}
                            </span>
                          </div>
                          <div className="flex flex-col gap-0.5">
                            <span className="text-text-secondary text-[10px]">Max R After Exit</span>
                            <span className="font-mono font-bold text-text-primary">
                              {exitAnalysis.max_r_after_exit !== undefined && exitAnalysis.max_r_after_exit !== null
                                ? `${Number(exitAnalysis.max_r_after_exit).toFixed(2)}R`
                                : 'N/A'}
                            </span>
                          </div>
                          {exitAnalysis.max_r_after_exit !== null && exitAnalysis.max_r_after_exit !== undefined && Number(exitAnalysis.max_r_after_exit) > 0 && (
                            <div className="col-span-2 bg-amber-500/10 border border-amber-500/20 p-2 rounded-lg">
                              <p className="text-[10px] text-amber-400 font-medium">
                                Price went <span className="font-bold">{Number(exitAnalysis.max_r_after_exit).toFixed(2)}R</span> further after your exit
                              </p>
                            </div>
                          )}
                          <div className="flex flex-col gap-0.5">
                            <span className="text-text-secondary text-[10px]">Exit Zone</span>
                            <span className="font-semibold text-text-primary capitalize">{exitAnalysis.exit_zone_type || 'N/A'}</span>
                          </div>
                          <div className="flex flex-col gap-0.5">
                            <span className="text-text-secondary text-[10px]">Method</span>
                            <span className="font-semibold text-text-primary capitalize">
                              {exitAnalysis.validation_method === 'manual' ? '👤 Human' : '🤖 System'}
                            </span>
                          </div>
                          {exitAnalysis.time_to_tp_after_exit !== null && exitAnalysis.time_to_tp_after_exit !== undefined && (
                            <div className="flex flex-col gap-0.5 col-span-2">
                              <span className="text-text-secondary text-[10px]">Time to TP After Exit</span>
                              <span className="font-mono font-semibold text-text-primary">
                                {exitAnalysis.time_to_tp_after_exit}m
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Manual Validation — shown when system is inconclusive */}
                      {isInconclusive && (
                        <ProtectedAction roles={[UserRole.Admin, UserRole.Editor]}>
                          <div className="space-y-2 pt-1 border-t border-border-default/30">
                          <div className="flex items-center gap-1.5">
                            <AlertCircle className="w-3.5 h-3.5 text-amber-400" />
                            <span className="text-[10px] text-amber-400 font-bold">System couldn&apos;t validate — manual input needed</span>
                          </div>
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={manualValidateMutation.isPending}
                              onClick={async () => {
                                if (!selectedSignalId) return;
                                try {
                                  await manualValidateMutation.mutateAsync({
                                    id: selectedSignalId,
                                    exit_correct: true,
                                    notes: 'Human: price reversed after exit.',
                                  });
                                  toast.success('Validation Saved', 'Exit marked as correct.');
                                  refetchDetail();
                                  refetchSignals();
                                } catch {
                                  toast.error('Save Failed', 'Could not save manual validation.');
                                }
                              }}
                              className="flex-1 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10 text-[10px] h-7 disabled:opacity-40"
                            >
                              {manualValidateMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3 mr-1" />}
                              Yes, price reversed ✓
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={manualValidateMutation.isPending}
                              onClick={async () => {
                                if (!selectedSignalId) return;
                                try {
                                  await manualValidateMutation.mutateAsync({
                                    id: selectedSignalId,
                                    exit_correct: false,
                                    notes: 'Human: price hit TP after exit.',
                                  });
                                  toast.success('Validation Saved', 'Exit marked as incorrect.');
                                  refetchDetail();
                                  refetchSignals();
                                } catch {
                                  toast.error('Save Failed', 'Could not save manual validation.');
                                }
                              }}
                              className="flex-1 border-rose-500/30 text-rose-400 hover:bg-rose-500/10 text-[10px] h-7 disabled:opacity-40"
                            >
                              {manualValidateMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <X className="w-3 h-3 mr-1" />}
                              No, price hit TP ✗
                            </Button>
                          </div>
                        </div>
                        </ProtectedAction>
                      )}

                      {/* Educational tone for mistake quality */}
                      {exitQuality === 'mistake' && (
                        <div className="bg-amber-500/10 border border-amber-500/20 p-2.5 rounded-lg">
                          <p className="text-[10px] text-amber-400 leading-relaxed">
                            Every exit teaches something. Review the lesson above and consider what structural signal would have kept you in the trade.
                          </p>
                        </div>
                      )}

                      <p className="text-[9px] text-text-secondary/40 italic text-center">
                        Exit analysis is retrospective only — it does not change the trade outcome.
                      </p>
                    </div>
                  );
                })()}

                {/* SKIP VALIDATION SECTION — for NotTakenMissed and NotTakenSkipped signals */}
                {(signalDetail.status === SignalStatus.NotTakenMissed ||
                  signalDetail.status === SignalStatus.NotTakenSkipped) && (() => {
                  const isValidated = signalDetail.skip_validated !== null && signalDetail.skip_validated !== undefined;
                  const isInconclusive = signalDetail.skip_validated === null || signalDetail.skip_validated === undefined;

                  return (
                    <div className="bg-bg-elevated/40 border border-slate-500/20 p-4 rounded-xl space-y-3">
                      {/* Header */}
                      <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        <FileText className="w-4 h-4 text-slate-400" />
                        Skip Validation
                      </div>

                      {/* Validation Status */}
                      <div className="bg-bg-surface/50 border border-border-default/40 p-3 rounded-lg space-y-2">
                        <span className="text-[10px] text-text-secondary font-bold uppercase tracking-wider block">Was skipping correct?</span>
                        {isValidated ? (
                          signalDetail.skip_validated === true ? (
                            <div className="flex items-center gap-2">
                              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                              <span className="text-sm font-bold text-emerald-400">Skip was CORRECT ✓</span>
                              <span className="text-[10px] text-text-secondary/60">(price reversed — would have lost)</span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                              <span className="text-sm font-bold text-rose-400">Skip was INCORRECT ✗</span>
                              <span className="text-[10px] text-text-secondary/60">(valid trade missed — price hit TP)</span>
                            </div>
                          )
                        ) : (
                          <div className="flex items-center gap-2">
                            <HelpCircle className="w-4 h-4 text-text-secondary/60 shrink-0" />
                            <span className="text-sm font-medium text-text-secondary/70">Validation Pending...</span>
                          </div>
                        )}
                      </div>

                      {/* Skip reason */}
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-text-secondary text-[10px] font-bold uppercase tracking-wider">Reason:</span>
                        <Badge
                          variant="outline"
                          className="text-[10px] py-0.5 px-2 capitalize border-slate-500/30 text-slate-400 bg-slate-500/10"
                        >
                          {signalDetail.not_taken_reason?.replace('_', ' ') || 'N/A'}
                        </Badge>
                      </div>

                      {/* Manual Validation — shown when system is inconclusive */}
                      {isInconclusive && (
                        <ProtectedAction roles={[UserRole.Admin, UserRole.Editor]}>
                          <div className="space-y-2 pt-1 border-t border-border-default/30">
                          <div className="flex items-center gap-1.5">
                            <AlertCircle className="w-3.5 h-3.5 text-amber-400" />
                            <span className="text-[10px] text-amber-400 font-bold">System couldn&apos;t validate — manual input needed</span>
                          </div>
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={manualValidateMutation.isPending}
                              onClick={async () => {
                                if (!selectedSignalId) return;
                                try {
                                  await manualValidateMutation.mutateAsync({
                                    id: selectedSignalId,
                                    skip_validated: false,
                                    notes: 'Human: price hit TP — valid trade was missed.',
                                  });
                                  toast.success('Validation Saved', 'Skip marked as incorrect (valid trade missed).');
                                  refetchDetail();
                                  refetchSignals();
                                } catch {
                                  toast.error('Save Failed', 'Could not save manual validation.');
                                }
                              }}
                              className="flex-1 border-rose-500/30 text-rose-400 hover:bg-rose-500/10 text-[10px] h-7 disabled:opacity-40"
                            >
                              {manualValidateMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <X className="w-3 h-3 mr-1" />}
                              No, price hit TP ✗
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={manualValidateMutation.isPending}
                              onClick={async () => {
                                if (!selectedSignalId) return;
                                try {
                                  await manualValidateMutation.mutateAsync({
                                    id: selectedSignalId,
                                    skip_validated: true,
                                    notes: 'Human: price reversed — skip was correct.',
                                  });
                                  toast.success('Validation Saved', 'Skip marked as correct.');
                                  refetchDetail();
                                  refetchSignals();
                                } catch {
                                  toast.error('Save Failed', 'Could not save manual validation.');
                                }
                              }}
                              className="flex-1 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10 text-[10px] h-7 disabled:opacity-40"
                            >
                              {manualValidateMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3 mr-1" />}
                              Yes, price reversed ✓
                            </Button>
                          </div>
                        </div>
                        </ProtectedAction>
                      )}

                      <p className="text-[9px] text-text-secondary/40 italic text-center">
                        Validation never changes the outcome — it only adds learning data.
                      </p>
                    </div>
                  );
                })()}

                {/* HUMAN NOTES SECTION */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[10px] font-bold text-text-secondary uppercase tracking-wider">
                    <span>Human trade logs</span>
                    {!isViewer && notesSaving === 'saving' && (
                      <span className="text-accent-blue flex items-center gap-1 font-mono text-[9px] animate-pulse">
                        <Loader2 className="w-2.5 h-2.5 animate-spin" /> Saving...
                      </span>
                    )}
                    {!isViewer && notesSaving === 'saved' && (
                      <span className="text-accent-green flex items-center gap-0.5 font-mono text-[9px]">
                        <Check className="w-2.5 h-2.5" /> Saved
                      </span>
                    )}
                  </div>
                  {isViewer ? (
                    <div className="text-xs text-text-secondary leading-relaxed min-h-[60px] p-2 bg-bg-base/30 rounded border border-border-default/30">
                      {notesText || <span className="italic opacity-50">No notes</span>}
                    </div>
                  ) : (
                    <textarea
                      rows={3}
                      placeholder="Enter discretionary trader log details, structural updates, exit reason, or notes..."
                      value={notesText}
                      onChange={(e) => setNotesText(e.target.value)}
                      onBlur={handleNotesBlur}
                      className="w-full bg-bg-elevated border border-border-default rounded-xl text-xs text-text-primary px-3.5 py-2.5 focus:border-accent-green focus:outline-none placeholder-text-secondary/50 font-medium"
                    />
                  )}
                </div>

                {/* MINI FORM OVERLAYS FOR DETAILED ACTIONS */}
                {activeForm === 'skip' && (
                  <div className="bg-bg-elevated border border-border-default p-4 rounded-xl space-y-4 animate-in slide-in-from-bottom duration-300">
                    <div className="flex items-center justify-between pb-1.5 border-b border-border-default/40">
                      <span className="text-xs font-bold text-text-primary">Record Skip details</span>
                      <button onClick={() => setActiveForm(null)} className="text-text-secondary hover:text-text-primary">
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="space-y-2">
                      <Label className="text-xs text-text-secondary font-bold uppercase tracking-wider">Select Skip Reason</Label>
                      <div className="flex flex-col gap-2">
                        <label className="flex items-center gap-2 px-3 py-2 bg-bg-surface/50 border border-border-default/50 rounded-lg cursor-pointer hover:bg-bg-surface transition-colors">
                          <input
                            type="radio"
                            name="skip_reason"
                            checked={skipReason === 'chose_skip'}
                            onChange={() => setSkipReason('chose_skip')}
                            className="text-accent-green focus:ring-accent-green"
                          />
                          <span className="text-xs text-text-primary">Chose to skip (discretionary)</span>
                        </label>

                        <label className="flex items-center gap-2 px-3 py-2 bg-bg-surface/50 border border-border-default/50 rounded-lg cursor-pointer hover:bg-bg-surface transition-colors">
                          <input
                            type="radio"
                            name="skip_reason"
                            checked={skipReason === 'missed'}
                            onChange={() => setSkipReason('missed')}
                            className="text-accent-green focus:ring-accent-green"
                          />
                          <span className="text-xs text-text-primary">Missed (couldn&apos;t take it)</span>
                        </label>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs text-text-secondary">Discretionary notes</Label>
                      <textarea
                        rows={2}
                        value={skipNotes}
                        onChange={(e) => setSkipNotes(e.target.value)}
                        placeholder="Add notes about why this signal was skipped/missed..."
                        className="w-full bg-bg-surface border border-border-default rounded-lg text-xs p-2.5 focus:border-accent-green focus:outline-none"
                      />
                    </div>

                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={handleSkipConfirm}
                        className="flex-1 bg-accent-green hover:bg-accent-green/90 text-bg-base font-semibold"
                      >
                        Confirm
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setActiveForm(null)}
                        className="flex-1 border-border-default text-text-primary hover:bg-bg-surface"
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}

                {activeForm === 'early_exit' && (
                  <div className="bg-bg-elevated border border-border-default p-4 rounded-xl space-y-3.5 animate-in slide-in-from-bottom duration-300">
                    <div className="flex items-center justify-between pb-1.5 border-b border-border-default/40">
                      <span className="text-xs font-bold text-text-primary">Record Early Exit Trade Form</span>
                      <button onClick={() => setActiveForm(null)} className="text-text-secondary hover:text-text-primary">
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label className="text-xs text-text-secondary font-semibold">Exit Price</Label>
                        <Input
                          type="number"
                          step="any"
                          value={exitPrice}
                          onChange={(e) => setExitPrice(e.target.value)}
                          placeholder="e.g. 1.0542"
                          className="bg-bg-surface border-border-default text-xs h-8"
                        />
                      </div>

                      <div className="space-y-1">
                        <Label className="text-xs text-text-secondary font-semibold">Reason</Label>
                        <Select value={exitReason} onValueChange={(val) => setExitReason(val as EarlyExitReason)}>
                          <SelectTrigger className="bg-bg-surface border-border-default text-xs h-8">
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
                        <Label className="text-xs text-text-secondary font-semibold">Zone Type</Label>
                        <Select value={exitZoneType} onValueChange={setExitZoneType}>
                          <SelectTrigger className="bg-bg-surface border-border-default text-xs h-8">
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
                      <Label className="text-xs text-text-secondary font-semibold">Human Notes</Label>
                      <textarea
                        rows={2}
                        value={exitNotes}
                        onChange={(e) => setExitNotes(e.target.value)}
                        placeholder="State structural breakdown / discretion details..."
                        className="w-full bg-bg-surface border border-border-default rounded-lg text-xs p-2.5 focus:border-accent-green focus:outline-none"
                      />
                    </div>

                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={handleEarlyExitConfirm}
                        className="flex-1 bg-accent-green hover:bg-accent-green/90 text-bg-base font-semibold"
                      >
                        Confirm Early Exit
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setActiveForm(null)}
                        className="flex-1 border-border-default text-text-primary hover:bg-bg-surface"
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ACTION BUTTON GROUPS (at the bottom of detail panel) */}
          {signalDetail && (
            <div className="pt-6 border-t border-border-default/50 space-y-3 mt-6">
              {/* Transitions for Generated / AIAnalyzed / PendingReview */}
              {(signalDetail.status === SignalStatus.PendingReview ||
                signalDetail.status === SignalStatus.Generated ||
                signalDetail.status === SignalStatus.AIAnalyzed) && (
                <ProtectedAction roles={[UserRole.Admin, UserRole.Editor]}>
                  <div className="flex flex-col gap-2">
                    <div className="flex gap-2">
                      <Button
                        onClick={handleApprove}
                        className="flex-1 bg-accent-green hover:bg-accent-green/90 text-bg-base font-semibold text-xs py-2"
                      >
                        Approve
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setActiveForm('skip');
                          setSkipReason('chose_skip');
                        }}
                        className="flex-1 border-border-default text-text-primary hover:bg-bg-elevated text-xs py-2"
                      >
                        Skip (Choose)
                      </Button>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        onClick={handleMarkAsMissed}
                        className="flex-1 border-border-default text-text-secondary hover:text-text-primary hover:bg-bg-elevated text-xs py-2"
                      >
                        Mark as Missed
                      </Button>
                      <Button
                        variant="outline"
                        onClick={handleReject}
                        className="flex-1 border-rose-500/30 text-rose-400 hover:bg-rose-500/10 hover:border-rose-500/50 text-xs py-2"
                      >
                        Reject (Invalid)
                      </Button>
                    </div>
                  </div>
                </ProtectedAction>
              )}

              {/* Status transitions for Approved */}
              {signalDetail.status === SignalStatus.Approved && (
                <ProtectedAction roles={[UserRole.Admin, UserRole.Editor]}>
                  <div className="flex flex-col gap-2">
                    <Button
                      onClick={handleExecuteTrade}
                      className="w-full bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-bold flex items-center justify-center gap-1.5 py-2.5 text-xs shadow-md shadow-accent-blue/15"
                    >
                      <DollarSign className="w-4 h-4" />
                      Execute Trade Action
                    </Button>
                    <Button
                      variant="outline"
                      onClick={handleReject}
                      className="w-full border-rose-500/30 text-rose-400 hover:bg-rose-500/10 hover:border-rose-500/50 text-xs py-2"
                    >
                      Reject (Invalid)
                    </Button>
                  </div>
                </ProtectedAction>
              )}

              {/* Status transitions for Executed */}
              {signalDetail.status === SignalStatus.Executed && (
                <ProtectedAction roles={[UserRole.Admin, UserRole.Editor]}>
                  <div className="space-y-2">
                    <div className="grid grid-cols-3 gap-2">
                      <Button
                        onClick={() => handleRecordOutcome(SignalOutcome.win)}
                        className="bg-accent-green hover:bg-accent-green/90 text-bg-base font-bold text-xs py-2"
                      >
                        Record Win
                      </Button>
                      <Button
                        onClick={() => handleRecordOutcome(SignalOutcome.loss)}
                        className="bg-accent-orange hover:bg-accent-orange/90 text-bg-base font-bold text-xs py-2"
                      >
                        Record Loss
                      </Button>
                      <Button
                        onClick={() => handleRecordOutcome(SignalOutcome.breakeven)}
                        className="bg-zinc-600 hover:bg-zinc-500 text-text-primary font-bold text-xs py-2"
                      >
                        Breakeven
                      </Button>
                    </div>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setActiveForm('early_exit');
                        setExitPrice(String(signalDetail.entry_price));
                      }}
                      className="w-full border-accent-yellow/40 text-accent-yellow hover:bg-accent-yellow/10 font-semibold text-xs py-2"
                    >
                      Record Early Exit Form
                    </Button>
                  </div>
                </ProtectedAction>
              )}

              {/* Terminal message */}
              {(signalDetail.status === SignalStatus.ClosedWin ||
                signalDetail.status === SignalStatus.ClosedLoss ||
                signalDetail.status === SignalStatus.ClosedEarlyExit ||
                signalDetail.status === SignalStatus.ClosedBreakeven ||
                signalDetail.status === SignalStatus.Rejected ||
                signalDetail.status === SignalStatus.NotTakenMissed ||
                signalDetail.status === SignalStatus.NotTakenSkipped ||
                signalDetail.status === SignalStatus.Expired) && (
                <div className="p-3 bg-bg-elevated/40 border border-border-default/50 rounded-xl flex items-center gap-2 text-text-secondary select-none">
                  <CheckCircle2 className="w-5 h-5 text-text-secondary/70 shrink-0" />
                  <span className="text-[11px] font-medium leading-tight">
                    This signal is in a terminal state ({signalDetail.status}). Outcome is finalized.
                  </span>
                </div>
              )}

              {/* Replay button for Executed / Closed / Backtest signals */}
              {(signalDetail.type === SignalType.backtest ||
                signalDetail.status === SignalStatus.Executed ||
                signalDetail.status === SignalStatus.ClosedWin ||
                signalDetail.status === SignalStatus.ClosedLoss ||
                signalDetail.status === SignalStatus.ClosedEarlyExit ||
                signalDetail.status === SignalStatus.ClosedBreakeven) && (
                <Button
                  onClick={() => {
                    setIsSheetOpen(false);
                    router.push(`/signals/${signalDetail.id}/replay`);
                  }}
                  className="w-full bg-indigo-600 hover:bg-indigo-750 text-white font-bold flex items-center justify-center gap-1.5 py-2.5 text-xs shadow-md shadow-indigo-600/15"
                >
                  <Activity className="w-4 h-4" />
                  Launch Replay Viewer
                </Button>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* CONFIRMATION DIALOG MODAL */}
      {confirmation && (
        <Dialog open={confirmation.isOpen} onOpenChange={(open) => !open && setConfirmation(null)}>
          <DialogContent className="bg-bg-surface border-border-default max-w-sm text-text-primary p-6 rounded-2xl shadow-2xl">
            <DialogHeader className="space-y-2">
              <div className="w-10 h-10 rounded-full bg-accent-orange/15 border border-accent-orange/30 flex items-center justify-center mb-1">
                <AlertTriangle className="w-5 h-5 text-accent-orange" />
              </div>
              <DialogTitle className="text-lg font-extrabold tracking-tight text-text-primary">
                {confirmation.title}
              </DialogTitle>
              <DialogDescription className="text-xs text-text-secondary leading-relaxed">
                {confirmation.description}
              </DialogDescription>
            </DialogHeader>

            <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-300 font-bold text-[10px] rounded-lg text-center select-none uppercase tracking-wider">
              ⚠️ This cannot be undone!
            </div>

            <DialogFooter className="flex gap-2.5 mt-2">
              <Button
                onClick={() => {
                  confirmation.onConfirm();
                }}
                className="flex-1 bg-accent-green hover:bg-accent-green/90 text-bg-base font-bold text-xs h-9"
              >
                Confirm Outcome
              </Button>
              <Button
                variant="outline"
                onClick={() => setConfirmation(null)}
                className="flex-1 border-border-default text-text-primary hover:bg-bg-elevated text-xs h-9"
              >
                Cancel
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

