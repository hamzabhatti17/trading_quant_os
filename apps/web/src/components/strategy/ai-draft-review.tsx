import React, { useState } from 'react';
import { StrategyDraft, useApproveStrategyDraft, useRejectStrategyDraft } from '@/hooks/use-strategy-drafts';
import { SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { 
  Check, 
  X, 
  Sparkles, 
  Percent, 
  Target, 
  Cpu, 
  AlertTriangle,
  Lightbulb,
  FileCode,
  Terminal,
} from 'lucide-react';
import { toast } from 'sonner';

interface AIDraftReviewProps {
  draft: StrategyDraft;
  onSuccess: () => void;
  onClose: () => void;
}

export function AIDraftReview({ draft, onSuccess, onClose }: AIDraftReviewProps) {
  const approveMutation = useApproveStrategyDraft();
  const rejectMutation = useRejectStrategyDraft();
  const [isRejecting, setIsRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  const handleApprove = async () => {
    try {
      const res = await approveMutation.mutateAsync(draft.id);
      toast.success('Strategy draft approved successfully! Added to your Strategy list.');
      onSuccess();
    } catch (err: any) {
      toast.error(err.message || 'Failed to approve strategy draft.');
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectReason.trim()) {
      toast.error('Please provide a reason for rejecting the draft.');
      return;
    }
    try {
      await rejectMutation.mutateAsync({ id: draft.id, reason: rejectReason });
      toast.info('Draft rejected. Feedback saved to help improve future hypotheses.');
      onSuccess();
    } catch (err: any) {
      toast.error(err.message || 'Failed to reject strategy draft.');
    }
  };

  // Harmonized confidence color
  const confidence = parseFloat(draft.confidence_in_hypothesis);
  let confidenceColor = 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20';
  if (confidence < 50) {
    confidenceColor = 'text-rose-400 bg-rose-500/10 border-rose-500/20';
  } else if (confidence < 75) {
    confidenceColor = 'text-amber-400 bg-amber-500/10 border-amber-500/20';
  }

  return (
    <SheetContent className="bg-bg-surface border-border-default text-text-primary w-full sm:max-w-2xl overflow-y-auto custom-scrollbar flex flex-col justify-between">
      <div className="space-y-6 flex-1">
        <SheetHeader>
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-accent-blue" />
            <Badge variant="outline" className="text-[10px] bg-accent-blue/15 text-accent-blue font-bold px-2 py-0.5 uppercase tracking-wider rounded border-accent-blue/30">
              AI Strategy Hypothesis
            </Badge>
          </div>
          <SheetTitle className="text-2xl font-extrabold tracking-tight text-text-primary mt-1">
            {draft.name}
          </SheetTitle>
          <SheetDescription className="text-xs text-text-secondary">
            Generated on {new Date(draft.generated_at).toLocaleDateString()}
          </SheetDescription>
        </SheetHeader>

        {isRejecting ? (
          <form onSubmit={handleRejectSubmit} className="space-y-4 py-4 animate-in fade-in duration-200">
            <h3 className="text-lg font-bold text-text-primary flex items-center gap-2">
              <X className="w-5 h-5 text-rose-400" />
              Provide Rejection Feedback
            </h3>
            <p className="text-sm text-text-secondary">
              Tell us why this draft didn't meet your expectations. The system will process this feedback to calibrate future model generations.
            </p>
            <div className="space-y-2">
              <Label className="text-sm font-semibold text-text-primary">Reason for Rejection</Label>
              <textarea
                placeholder="E.g., The entry conditions are too simplistic, or the expected risk-to-reward ratio is not achievable under normal spread conditions."
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                rows={5}
                required
                className="flex min-h-[100px] w-full rounded-md border border-border-default bg-bg-elevated px-3 py-2 text-sm text-text-primary placeholder:text-text-secondary focus:border-accent-blue focus:outline-none focus:ring-1 focus:ring-accent-blue disabled:cursor-not-allowed disabled:opacity-50"
              />
            </div>
            <div className="flex items-center gap-3 pt-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setIsRejecting(false)}
                className="border border-border-default text-text-secondary hover:bg-bg-elevated"
              >
                Back to Review
              </Button>
              <Button
                type="submit"
                className="bg-rose-600 hover:bg-rose-500 text-white font-bold flex-1"
              >
                Confirm Rejection
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-6 py-2">
            {/* Core Metrics */}
            <div className="grid grid-cols-2 gap-4">
              <div className={`p-4 rounded-xl border flex flex-col justify-between min-h-[90px] ${confidenceColor}`}>
                <span className="text-[10px] uppercase font-bold tracking-wider opacity-80 block">
                  AI Confidence
                </span>
                <span className="text-2xl font-extrabold font-mono block mt-2">
                  {Math.round(confidence)}%
                </span>
              </div>
              <div className="p-4 rounded-xl border border-accent-blue/20 bg-accent-blue/10 text-accent-blue flex flex-col justify-between min-h-[90px]">
                <span className="text-[10px] uppercase font-bold tracking-wider opacity-80 block">
                  Expected R:R
                </span>
                <span className="text-2xl font-extrabold font-mono block mt-2 flex items-center gap-1">
                  <Target className="w-5 h-5" />
                  {parseFloat(draft.expected_rr).toFixed(1)}R
                </span>
              </div>
            </div>

            {/* Hypothesis explanation */}
            <div className="space-y-2">
              <Label className="text-xs font-bold text-text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <Lightbulb className="w-3.5 h-3.5 text-accent-yellow" />
                Strategy Hypothesis
              </Label>
              <p className="text-sm text-text-primary leading-relaxed bg-bg-elevated/50 p-4 rounded-lg border border-border-default/60">
                {draft.hypothesis}
              </p>
            </div>

            {/* Entry Conditions */}
            <div className="space-y-2">
              <Label className="text-xs font-bold text-text-secondary uppercase tracking-wider">
                Entry Conditions (Backtest Rules)
              </Label>
              <ul className="space-y-1.5">
                {draft.entry_conditions.map((cond, idx) => (
                  <li key={idx} className="flex items-start gap-2 bg-bg-elevated border border-border-default rounded-lg px-3 py-2 text-sm text-text-primary font-medium">
                    <Check className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                    <span>{cond}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Exit Conditions */}
            <div className="space-y-2">
              <Label className="text-xs font-bold text-text-secondary uppercase tracking-wider">
                Exit Conditions & Risk Parameters
              </Label>
              <ul className="space-y-1.5">
                {draft.exit_conditions.map((cond, idx) => (
                  <li key={idx} className="flex items-start gap-2 bg-bg-elevated border border-border-default rounded-lg px-3 py-2 text-sm text-text-primary font-medium">
                    <X className="w-4 h-4 text-rose-400/80 mt-0.5 shrink-0" />
                    <span>{cond}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Recommendations */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-xs font-bold text-text-secondary uppercase tracking-wider block">
                  Recommended Pairs
                </Label>
                <div className="flex flex-wrap gap-1">
                  {draft.pair_recommendation.map((pair) => (
                    <Badge key={pair} variant="secondary" className="bg-bg-elevated border-border-default text-text-primary font-mono text-[10px] px-2 py-0.5 rounded">
                      {pair}
                    </Badge>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <Label className="text-xs font-bold text-text-secondary uppercase tracking-wider block">
                  Recommended Sessions
                </Label>
                <div className="flex flex-wrap gap-1">
                  {draft.session_recommendation.map((sess) => (
                    <Badge key={sess} variant="secondary" className="bg-purple-500/10 text-purple-400 border-purple-500/20 font-semibold text-[10px] px-2 py-0.5 rounded">
                      {sess}
                    </Badge>
                  ))}
                </div>
              </div>
            </div>

            {/* Full Reasoning */}
            <div className="space-y-2">
              <Label className="text-xs font-bold text-text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-accent-blue" />
                Quantitative Reasoning Basis
              </Label>
              <div className="text-sm text-text-secondary leading-relaxed bg-bg-elevated/30 p-4 rounded-lg border border-border-default/50 whitespace-pre-line">
                {draft.reasoning}
              </div>
            </div>

            {/* Warnings */}
            {draft.warnings && draft.warnings.length > 0 && (
              <div className="space-y-2">
                <Label className="text-xs font-bold text-text-secondary uppercase tracking-wider flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-accent-orange" />
                  Warnings & Risk Exposures
                </Label>
                <ul className="space-y-1.5">
                  {draft.warnings.map((warn, idx) => (
                    <li key={idx} className="flex items-start gap-2 bg-accent-orange/5 border border-accent-orange/20 rounded-lg px-3 py-2 text-xs text-text-primary leading-relaxed font-semibold">
                      <AlertTriangle className="w-3.5 h-3.5 text-accent-orange shrink-0 mt-0.5" />
                      <span>{warn}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Rules JSON Draft */}
            <div className="space-y-2">
              <Label className="text-xs font-bold text-text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <FileCode className="w-3.5 h-3.5 text-purple-400" />
                Durable Rules Configuration Draft (JSON)
              </Label>
              <div className="rounded-lg border border-border-default bg-bg-base/80 p-4 overflow-x-auto max-h-48 custom-scrollbar">
                <pre className="text-xs font-mono text-purple-300">
                  {JSON.stringify(draft.rules_json_draft, null, 2)}
                </pre>
              </div>
            </div>
          </div>
        )}
      </div>

      {!isRejecting && (
        <div className="border-t border-border-default pt-4 flex items-center justify-between gap-3 mt-6">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setIsRejecting(true)}
            className="border border-border-default text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 hover:border-rose-500/30 font-semibold"
          >
            <X className="w-4 h-4 mr-2" />
            Reject Draft
          </Button>
          <Button
            type="button"
            onClick={handleApprove}
            className="bg-accent-green hover:bg-accent-green/95 text-bg-base font-extrabold flex-1 shadow-lg shadow-accent-green/10"
          >
            <Check className="w-4 h-4 mr-2" />
            Approve & Import Strategy
          </Button>
        </div>
      )}
    </SheetContent>
  );
}
