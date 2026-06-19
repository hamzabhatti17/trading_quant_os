'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useStrategies } from '@/hooks/use-strategies';
import { useFineTuneStats } from '@/hooks/use-fine-tune';
import { config } from '@/lib/config';
import { StrategyStatus, AssetClass } from '@quant-os/shared-types';
import { UserRole } from '@quant-os/shared-types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { StrategyForm } from '@/components/strategy/strategy-form';
import { AIDraftForm } from '@/components/strategy/ai-draft-form';
import { AIDraftReview } from '@/components/strategy/ai-draft-review';
import { useStrategyDrafts, StrategyDraft } from '@/hooks/use-strategy-drafts';
import { useRole } from '@/hooks/use-role';
import { ProtectedAction } from '@/components/protected-action';
import { formatDistanceToNow, parseISO, isValid } from 'date-fns';
import { 
  Search, 
  Cpu, 
  Activity, 
  Calendar, 
  Plus, 
  X,
  SlidersHorizontal,
  Layers,
  GitCompare,
  Sparkles,
} from 'lucide-react';

export default function StrategiesPage() {
  const router = useRouter();
  const { isViewer } = useRole();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [assetClassFilter, setAssetClassFilter] = useState<string>('ALL');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isAiGenOpen, setIsAiGenOpen] = useState(false);
  const [reviewingDraft, setReviewingDraft] = useState<StrategyDraft | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  
  const { data: fineTuneStats } = useFineTuneStats();

  // Map "ALL" filter option to undefined for API call
  const apiStatus = statusFilter !== 'ALL' ? (statusFilter as StrategyStatus) : undefined;
  const apiAssetClass = assetClassFilter !== 'ALL' ? (assetClassFilter as AssetClass) : undefined;

  const { data, isLoading, refetch } = useStrategies({
    search: search || undefined,
    status: apiStatus,
    asset_class: apiAssetClass,
    limit: 100, // retrieve all strategies for the client grid
  });

  const strategiesList = data?.items || [];

  const { data: draftsList, refetch: refetchDrafts } = useStrategyDrafts();
  const pendingDrafts = draftsList?.filter((d) => !d.is_approved && !d.is_rejected) || [];

  const handleClearFilters = () => {
    setSearch('');
    setStatusFilter('ALL');
    setAssetClassFilter('ALL');
  };

  const toggleCompare = (id: string) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) return prev; // max 3
      return [...prev, id];
    });
  };

  const getStatusBadgeStyles = (status: StrategyStatus) => {
    const styles: Record<StrategyStatus, string> = {
      [StrategyStatus.Draft]: 'bg-bg-elevated border-border-default text-text-secondary',
      [StrategyStatus.HistoricalPassed]: 'bg-accent-blue/10 border-accent-blue/30 text-accent-blue',
      [StrategyStatus.ForwardTesting]: 'bg-purple-500/10 border-purple-500/30 text-purple-400',
      [StrategyStatus.LiveApproved]: 'bg-accent-green/20 border-accent-green/40 text-accent-green',
      [StrategyStatus.Active]: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 font-semibold',
      [StrategyStatus.Degrading]: 'bg-accent-orange/15 border-accent-orange/30 text-accent-orange',
      [StrategyStatus.UnderReview]: 'bg-accent-yellow/15 border-accent-yellow/30 text-accent-yellow',
      [StrategyStatus.Retired]: 'bg-bg-elevated/40 border-border-default/40 text-text-secondary/60 line-through',
    };
    return styles[status] || 'bg-bg-elevated border-border-default text-text-secondary';
  };

  const formatLastUpdated = (dateString: string) => {
    try {
      const date = parseISO(dateString);
      if (!isValid(date)) return 'unknown';
      return formatDistanceToNow(date, { addSuffix: true });
    } catch {
      return 'unknown';
    }
  };

  const renderHealthScore = (score: number | undefined, isDegrading: boolean) => {
    if (score === undefined) return 'N/A';
    
    let colorClass = 'text-accent-green';
    if (score < 50 || isDegrading) {
      colorClass = 'text-accent-orange';
    } else if (score < 75) {
      colorClass = 'text-accent-yellow';
    }

    return (
      <div className="flex items-center gap-1.5">
        <Activity className={`w-4 h-4 ${colorClass}`} />
        <span className={`font-mono font-bold text-sm ${colorClass}`}>{Math.round(score)}%</span>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* HEADER SECTION */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-text-primary flex items-center gap-3">
            <Cpu className="w-8 h-8 text-accent-blue" />
            Strategy Manager
          </h1>
          <p className="text-sm text-text-secondary mt-1">
            Build, test, and manage systematic algorithmic trading models.
          </p>
        </div>

        <ProtectedAction roles={[UserRole.Admin, UserRole.Editor]}>
          <div className="flex items-center gap-3">
            {compareIds.length >= 2 && (
              <Button
                onClick={() => router.push(`/strategies/compare?ids=${compareIds.join(',')}`)}
                className="bg-purple-600 hover:bg-purple-500 text-white font-semibold flex items-center gap-1.5 shadow-md shadow-purple-500/15"
              >
                <GitCompare className="w-4 h-4" />
                Compare Selected ({compareIds.length})
              </Button>
            )}
            <Sheet open={isAiGenOpen} onOpenChange={setIsAiGenOpen}>
              <SheetTrigger asChild>
                <Button className="bg-purple-600/20 hover:bg-purple-600/30 text-purple-400 border border-purple-500/30 font-semibold flex items-center gap-1.5 shadow-md shadow-purple-500/5">
                  <Sparkles className="w-4 h-4 text-purple-400 animate-pulse" />
                  Generate AI Draft
                </Button>
              </SheetTrigger>
              <AIDraftForm
                onSuccess={() => {
                  refetchDrafts();
                  setIsAiGenOpen(false);
                }}
                onClose={() => setIsAiGenOpen(false)}
              />
            </Sheet>

            <Sheet open={isCreateOpen} onOpenChange={setIsCreateOpen}>
              <SheetTrigger asChild>
                <Button className="bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-semibold flex items-center gap-1.5 shadow-md shadow-accent-blue/15">
                  <Plus className="w-4 h-4" />
                  Create Strategy
                </Button>
              </SheetTrigger>
              <StrategyForm 
                onSuccess={() => {
                  refetch();
                  setIsCreateOpen(false);
                }} 
                onClose={() => setIsCreateOpen(false)} 
              />
            </Sheet>
          </div>
        </ProtectedAction>
        {/* Compare button visible to all roles */}
        {isViewer && compareIds.length >= 2 && (
          <Button
            onClick={() => router.push(`/strategies/compare?ids=${compareIds.join(',')}`)}
            className="bg-purple-600 hover:bg-purple-500 text-white font-semibold flex items-center gap-1.5 shadow-md shadow-purple-500/15"
          >
            <GitCompare className="w-4 h-4" />
            Compare Selected ({compareIds.length})
          </Button>
        )}
      </div>

      {/* PENDING AI HYPOTHESES SECTION */}
      {pendingDrafts.length > 0 && (
        <ProtectedAction roles={[UserRole.Admin, UserRole.Editor]}>
        <div className="p-5 rounded-xl border border-purple-500/30 bg-purple-500/5 animate-in slide-in-from-top-4 duration-300 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-purple-400 animate-pulse" />
              <h2 className="text-base font-bold text-text-primary">
                Pending AI Strategy Hypotheses ({pendingDrafts.length})
              </h2>
            </div>
            <span className="text-xs text-text-secondary">
              Review and approve drafts to import them as tradeable strategies
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {pendingDrafts.map((draft) => (
              <div
                key={draft.id}
                onClick={() => setReviewingDraft(draft)}
                className="cursor-pointer p-4 rounded-lg bg-bg-surface border border-border-default hover:border-purple-500/50 hover:bg-bg-surface/85 transition-all duration-200 flex flex-col justify-between gap-3 shadow-sm hover:shadow"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-text-primary line-clamp-1">
                      {draft.name}
                    </h3>
                    <Badge className="bg-purple-500/10 text-purple-400 border-transparent font-bold text-[9px] uppercase rounded px-1.5 py-0.5">
                      {Math.round(parseFloat(draft.confidence_in_hypothesis))}% Conf
                    </Badge>
                  </div>
                  <p className="text-xs text-text-secondary line-clamp-2 mt-1.5 leading-relaxed">
                    {draft.hypothesis}
                  </p>
                </div>
                
                <div className="flex items-center justify-between border-t border-border-default/40 pt-2 text-[10px] text-text-secondary">
                  <span className="capitalize font-semibold text-text-secondary">
                    {draft.inspiration_type.replace('_', ' ')}
                  </span>
                  <span className="font-mono text-purple-400 font-bold">
                    {parseFloat(draft.expected_rr).toFixed(1)}R R:R
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
        </ProtectedAction>
      )}

      {/* FINE-TUNE DATA PIPELINE PANEL */}
      {fineTuneStats && fineTuneStats.total_eligible_signals >= 100 && (
        <div className="p-6 rounded-2xl border border-accent-blue/30 bg-accent-blue/5 hover:border-accent-blue/50 transition-all duration-300 space-y-6 shadow-lg shadow-accent-blue/5 relative overflow-hidden">
          {/* Subtle background glow */}
          <div className="absolute -right-20 -top-20 w-48 h-48 rounded-full bg-accent-blue/10 blur-3xl pointer-events-none" />
          
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6 relative z-10">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-accent-blue animate-pulse" />
                <Badge className="bg-accent-blue/15 text-accent-blue border-transparent font-bold text-[10px] uppercase rounded-full px-2.5 py-0.5">
                  AI Fine-Tuning Pipeline
                </Badge>
              </div>
              <h2 className="text-xl font-extrabold text-text-primary tracking-tight">
                Train Your Custom Strategy & Exit Models
              </h2>
              <p className="text-xs text-text-secondary leading-relaxed">
                Export your validated paper and live trading signals as professional training datasets. Upload this file directly to OpenAI Fine-Tuning or Hugging Face to specialize an LLM on your unique trading behavior and strategy rules.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <ProtectedAction roles={[UserRole.Admin, UserRole.Editor]}>
                <Button
                  onClick={() => window.open(`${config.API_BASE_URL}/ai/fine-tune/export?type=signals`, '_blank')}
                  className="bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-bold shadow-md shadow-accent-blue/15 flex items-center gap-2 transition-all duration-200"
                >
                  <Plus className="w-4 h-4 rotate-45" /> Export Training Data (JSONL)
                </Button>
                
                <Button
                  onClick={() => window.open(`${config.API_BASE_URL}/ai/fine-tune/export?type=exits`, '_blank')}
                  className="bg-bg-elevated hover:bg-bg-elevated/80 text-text-primary border border-border-default font-bold flex items-center gap-2 transition-all duration-200"
                >
                  <SlidersHorizontal className="w-4 h-4" /> Export Exit Analysis Data
                </Button>
              </ProtectedAction>

              <a
                href="https://platform.openai.com/docs/guides/fine-tuning"
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-accent-blue hover:underline font-semibold"
              >
                OpenAI Fine-Tuning Docs →
              </a>
            </div>
          </div>

          {/* Stats & Progress section */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-4 border-t border-border-default/40">
            {/* Stat counts */}
            <div className="space-y-4">
              <h3 className="text-xs font-bold text-text-secondary uppercase tracking-wider">
                Dataset Metrics & Cost
              </h3>
              
              <div className="grid grid-cols-2 gap-4">
                <div className="p-3 rounded-xl bg-bg-surface border border-border-default/50 space-y-1">
                  <span className="text-[10px] text-text-secondary block">Total Eligible Samples</span>
                  <span className="text-2xl font-black text-text-primary font-mono leading-none">
                    {fineTuneStats.total_eligible_signals}
                  </span>
                </div>
                
                <div className="p-3 rounded-xl bg-bg-surface border border-border-default/50 space-y-1">
                  <span className="text-[10px] text-text-secondary block">Estimated Cost (OpenAI)</span>
                  <span className="text-2xl font-black text-accent-green font-mono leading-none">
                    ${fineTuneStats.estimated_training_cost_usd.toFixed(2)}
                  </span>
                </div>
              </div>
            </div>

            {/* Quality Breakdown */}
            <div className="space-y-3">
              <h3 className="text-xs font-bold text-text-secondary uppercase tracking-wider">
                Signal Quality Distribution
              </h3>
              
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-accent-green font-semibold flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-accent-green" /> Excellent
                  </span>
                  <span className="font-mono font-bold text-text-primary">
                    {fineTuneStats.signals_by_quality.excellent} signals
                  </span>
                </div>
                
                <div className="flex items-center justify-between text-xs">
                  <span className="text-accent-yellow font-semibold flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-accent-yellow" /> Good Setup
                  </span>
                  <span className="font-mono font-bold text-text-primary">
                    {fineTuneStats.signals_by_quality.good} signals
                  </span>
                </div>
                
                <div className="flex items-center justify-between text-xs">
                  <span className="text-accent-orange font-semibold flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-accent-orange" /> Poor/Skip Validated
                  </span>
                  <span className="font-mono font-bold text-text-primary">
                    {fineTuneStats.signals_by_quality.poor} signals
                  </span>
                </div>
              </div>
            </div>

            {/* Readiness Meter */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-text-secondary uppercase tracking-wider">
                  Model Readiness Meter
                </h3>
                <span className="text-xs font-mono font-bold text-text-primary">
                  {fineTuneStats.total_eligible_signals} / 500 signals
                </span>
              </div>
              
              {/* Progress Bar */}
              <div className="w-full bg-bg-elevated h-3 rounded-full overflow-hidden border border-border-default/40">
                <div 
                  className={`h-full rounded-full transition-all duration-500 ${
                    fineTuneStats.ready_for_fine_tuning 
                      ? 'bg-gradient-to-r from-accent-blue to-accent-green' 
                      : 'bg-gradient-to-r from-accent-blue to-purple-500'
                  }`}
                  style={{ width: `${Math.min(100, (fineTuneStats.total_eligible_signals / 500) * 100)}%` }}
                />
              </div>

              {/* Recommendation note */}
              <div className="p-2.5 rounded-lg bg-bg-surface/50 border border-border-default/30">
                <p className="text-[10px] text-text-secondary leading-relaxed font-medium">
                  💡 {fineTuneStats.recommendations[0]}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FILTER BAR */}
      <div className="p-4 rounded-xl border border-border-default bg-bg-surface flex flex-col md:flex-row md:items-center gap-3">
        {/* Search */}
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4.5 w-4.5 text-text-secondary" />
          <Input
            placeholder="Search strategy name or description..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 bg-bg-elevated border-border-default focus:border-accent-blue text-text-primary h-9.5"
          />
        </div>

        {/* Status dropdown */}
        <div className="w-full md:w-48">
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="bg-bg-elevated border-border-default text-text-primary h-9.5">
              <div className="flex items-center gap-1.5 text-xs font-medium">
                <SlidersHorizontal className="w-3.5 h-3.5 text-text-secondary" />
                <SelectValue placeholder="Status: All" />
              </div>
            </SelectTrigger>
            <SelectContent className="bg-bg-surface border-border-default text-text-primary">
              <SelectItem value="ALL">All Statuses</SelectItem>
              {Object.values(StrategyStatus).map((status) => (
                <SelectItem key={status} value={status}>
                  {status}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Asset Class dropdown */}
        <div className="w-full md:w-48">
          <Select value={assetClassFilter} onValueChange={setAssetClassFilter}>
            <SelectTrigger className="bg-bg-elevated border-border-default text-text-primary h-9.5">
              <div className="flex items-center gap-1.5 text-xs font-medium">
                <Layers className="w-3.5 h-3.5 text-text-secondary" />
                <SelectValue placeholder="Asset Class: All" />
              </div>
            </SelectTrigger>
            <SelectContent className="bg-bg-surface border-border-default text-text-primary">
              <SelectItem value="ALL">All Asset Classes</SelectItem>
              {Object.values(AssetClass).map((ac) => (
                <SelectItem key={ac} value={ac} className="capitalize">
                  {ac}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Clear Filters */}
        {(search || statusFilter !== 'ALL' || assetClassFilter !== 'ALL') && (
          <Button
            variant="ghost"
            onClick={handleClearFilters}
            className="text-text-secondary hover:text-text-primary flex items-center gap-1 text-xs hover:bg-bg-elevated h-9.5"
          >
            <X className="w-3.5 h-3.5" /> Clear
          </Button>
        )}
      </div>

      {/* STRATEGIES GRID / LIST */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[...Array(6)].map((_, idx) => (
            <div
              key={idx}
              className="p-6 rounded-xl border border-border-default bg-bg-surface/50 space-y-4"
            >
              <div className="flex items-center justify-between">
                <Skeleton className="h-6 w-32 bg-bg-elevated" />
                <Skeleton className="h-5 w-16 bg-bg-elevated rounded-full" />
              </div>
              <Skeleton className="h-4 w-full bg-bg-elevated" />
              <Skeleton className="h-4 w-2/3 bg-bg-elevated" />
              <div className="flex justify-between items-center pt-2">
                <Skeleton className="h-5 w-24 bg-bg-elevated" />
                <Skeleton className="h-5 w-12 bg-bg-elevated" />
              </div>
            </div>
          ))}
        </div>
      ) : strategiesList.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-12 rounded-2xl border border-dashed border-border-default bg-bg-surface/30 text-center min-h-[350px]">
          <div className="w-14 h-14 rounded-full bg-bg-elevated border border-border-default flex items-center justify-center mb-4">
            <Cpu className="w-7 h-7 text-text-secondary" />
          </div>
          <h3 className="text-lg font-bold text-text-primary">No strategies yet</h3>
          <p className="text-sm text-text-secondary max-w-sm mt-1 mb-6">
            Create your first systematic algorithmic trading strategy to start scanning and generating signals.
          </p>
          <ProtectedAction roles={[UserRole.Admin, UserRole.Editor]}>
            <Button
              onClick={() => setIsCreateOpen(true)}
              className="bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-semibold shadow-md shadow-accent-blue/15"
            >
              Create Strategy
            </Button>
          </ProtectedAction>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 animate-in fade-in duration-300">
          {strategiesList.map((strategy) => {
            const isDegrading = strategy.status === StrategyStatus.Degrading || !!strategy.health?.is_degrading;
            const healthScore = strategy.health?.health_score;
            const isCompareSelected = compareIds.includes(strategy.id);
            const isCompareDisabled = !isCompareSelected && compareIds.length >= 3;

            return (
              <div key={strategy.id} className="relative group">
                {/* Compare checkbox */}
                <button
                  type="button"
                  onClick={(e) => { e.preventDefault(); toggleCompare(strategy.id); }}
                  disabled={isCompareDisabled}
                  title={isCompareDisabled ? 'Max 3 strategies for comparison' : isCompareSelected ? 'Remove from comparison' : 'Add to comparison'}
                  className={`absolute top-3 right-3 z-10 w-6 h-6 rounded border-2 flex items-center justify-center transition-all ${
                    isCompareSelected
                      ? 'bg-purple-600 border-purple-500 text-white'
                      : isCompareDisabled
                      ? 'border-border-default/30 bg-bg-elevated/30 cursor-not-allowed opacity-40'
                      : 'border-border-default bg-bg-elevated hover:border-purple-500 hover:bg-purple-500/10'
                  }`}
                >
                  {isCompareSelected && <span className="text-[10px] font-bold">✓</span>}
                </button>

                <Link
                  href={`/strategies/${strategy.id}`}
                  className={`flex flex-col justify-between p-6 rounded-xl bg-bg-surface border transition-all duration-300 hover:bg-bg-surface/80 hover:translate-y-[-2px] ${
                    isCompareSelected
                      ? 'border-purple-500/50 shadow-lg shadow-purple-500/10'
                      : isDegrading
                      ? 'border-accent-orange hover:shadow-lg hover:shadow-accent-orange/5'
                      : 'border-border-default hover:border-accent-blue hover:shadow-lg hover:shadow-accent-blue/5'
                  }`}
                >
                <div>
                  {/* Top Bar */}
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <h3 className="text-lg font-bold text-text-primary group-hover:text-accent-blue transition-colors line-clamp-1">
                      {strategy.name}
                    </h3>
                    <Badge
                      variant="outline"
                      className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 whitespace-nowrap rounded ${getStatusBadgeStyles(
                        strategy.status
                      )}`}
                    >
                      {strategy.status}
                    </Badge>
                  </div>

                  {/* Description */}
                  <p className="text-sm text-text-secondary line-clamp-2 min-h-[40px] mb-4">
                    {strategy.description || 'No description provided.'}
                  </p>

                  {/* Asset class badges */}
                  <div className="flex flex-wrap gap-1.5 mb-6">
                    {strategy.asset_classes.map((ac) => (
                      <Badge
                        key={ac}
                        variant="secondary"
                        className="text-[10px] font-semibold bg-bg-elevated text-text-secondary border-transparent capitalize py-0.5 px-2"
                      >
                        {ac}
                      </Badge>
                    ))}
                    <Badge
                      variant="secondary"
                      className="text-[10px] font-mono bg-bg-base/50 text-accent-blue border-transparent py-0.5 px-2"
                    >
                      V{strategy.version}
                    </Badge>
                  </div>
                </div>

                {/* Bottom Bar */}
                <div className="border-t border-border-default pt-4 flex items-center justify-between mt-auto">
                  <div className="space-y-0.5">
                    <span className="text-[10px] text-text-secondary uppercase tracking-wider block">
                      Health Score
                    </span>
                    {renderHealthScore(healthScore, isDegrading)}
                  </div>

                  <div className="text-right space-y-0.5">
                    <span className="text-[10px] text-text-secondary uppercase tracking-wider block">
                      Last Updated
                    </span>
                    <span className="text-xs text-text-primary flex items-center gap-1 font-medium">
                      <Calendar className="w-3.5 h-3.5 text-text-secondary" />
                      {formatLastUpdated(strategy.updated_at)}
                    </span>
                  </div>
                </div>
              </Link>
            </div>
          );
          })}
        </div>
      )}

      {/* Reviewing Draft Sheet */}
      <Sheet open={!!reviewingDraft} onOpenChange={(open) => { if (!open) setReviewingDraft(null); }}>
        {reviewingDraft && (
          <AIDraftReview
            draft={reviewingDraft}
            onSuccess={() => {
              refetchDrafts();
              refetch();
              setReviewingDraft(null);
            }}
            onClose={() => setReviewingDraft(null)}
          />
        )}
      </Sheet>
    </div>
  );
}
