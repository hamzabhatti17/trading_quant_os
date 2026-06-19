import React, { useState } from 'react';
import { useGenerateStrategyDraft, StrategyDraftInput } from '@/hooks/use-strategy-drafts';
import { useStrategies } from '@/hooks/use-strategies';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import { 
  Sparkles, 
  TrendingUp, 
  ShieldAlert, 
  HelpCircle,
  Loader2,
  Clock,
} from 'lucide-react';
import { toast } from 'sonner';

interface AIDraftFormProps {
  onSuccess: (data?: any) => void;
  onClose: () => void;
}

export function AIDraftForm({ onSuccess, onClose }: AIDraftFormProps) {
  const { data: strategiesData } = useStrategies({ limit: 100 });
  const strategiesList = strategiesData?.items || [];
  const generateDraft = useGenerateStrategyDraft();

  const [assetClass, setAssetClass] = useState<string>('crypto');
  const [pairsText, setPairsText] = useState<string>('BTCUSDT');
  const [selectedSessions, setSelectedSessions] = useState<string[]>(['NY', 'LDN']);
  const [inspiration, setInspiration] = useState<'improve_existing' | 'new_approach' | 'fix_weakness'>('new_approach');
  const [existingStrategyId, setExistingStrategyId] = useState<string>('');
  const [targetRr, setTargetRr] = useState<number>(3.0);
  const [notes, setNotes] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState(false);

  const toggleSession = (session: string) => {
    setSelectedSessions((prev) =>
      prev.includes(session) ? prev.filter((s) => s !== session) : [...prev, session]
    );
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pairsText.trim()) {
      toast.error('Please enter at least one trading pair.');
      return;
    }
    if (selectedSessions.length === 0) {
      toast.error('Please select at least one trading session.');
      return;
    }
    if (inspiration === 'improve_existing' && !existingStrategyId) {
      toast.error('Please select a strategy to improve.');
      return;
    }

    const input: StrategyDraftInput = {
      asset_class: assetClass,
      pairs: pairsText.split(',').map((p) => p.trim().toUpperCase()),
      sessions: selectedSessions,
      inspiration,
      target_rr: targetRr,
      notes: notes || undefined,
    };

    if (inspiration === 'improve_existing') {
      input.existing_strategy_id = existingStrategyId;
    }

    setIsGenerating(true);
    try {
      const res = await generateDraft.mutateAsync(input);
      
      if (res.status === 'generating') {
        toast.info('Strategy hypothesis generation queued! This takes 10-30s in the background.', {
          duration: 6000,
        });
      } else {
        toast.success('Strategy hypothesis generated successfully!');
      }
      onSuccess(res);
    } catch (err: any) {
      toast.error(err.message || 'Failed to generate strategy draft.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <SheetContent className="bg-bg-surface border-border-default text-text-primary w-full sm:max-w-xl overflow-y-auto custom-scrollbar flex flex-col justify-between">
      {isGenerating ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-6">
          <div className="relative flex items-center justify-center">
            <div className="absolute w-20 h-20 rounded-full border-4 border-accent-blue/20 animate-ping" />
            <Loader2 className="w-12 h-12 text-accent-blue animate-spin" />
          </div>
          <div className="space-y-2">
            <h3 className="text-xl font-extrabold text-text-primary tracking-tight">
              AI Quantitative Analysis In Progress
            </h3>
            <p className="text-sm text-text-secondary max-w-sm">
              Our AI quantitative researcher is scanning historical signals, evaluating outcomes, identifying regime correlations, and formulating a mathematically backtestable hypothesis...
            </p>
          </div>
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-accent-blue/10 border border-accent-blue/20 text-accent-blue text-xs font-semibold animate-pulse">
            <Clock className="w-3.5 h-3.5" />
            Estimated time: 10 - 25 seconds
          </div>
        </div>
      ) : (
        <form onSubmit={handleGenerate} className="space-y-6 flex-1 flex flex-col justify-between">
          <div className="space-y-6">
            <SheetHeader>
              <SheetTitle className="text-2xl font-bold flex items-center gap-2">
                <Sparkles className="w-6 h-6 text-accent-blue" />
                Generate AI Strategy Draft
              </SheetTitle>
              <SheetDescription className="text-sm text-text-secondary">
                Harness deep learning and mathematical evaluation models to formulate concrete strategy setups.
              </SheetDescription>
            </SheetHeader>

            {/* Inspiration Type */}
            <div className="space-y-2.5">
              <Label className="text-xs font-semibold text-text-secondary uppercase tracking-wider">
                Select Inspiration Mode
              </Label>
              <div className="grid grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => setInspiration('new_approach')}
                  className={`flex flex-col items-center justify-center p-3 rounded-lg border text-center transition-all ${
                    inspiration === 'new_approach'
                      ? 'border-accent-blue bg-accent-blue/5 text-accent-blue'
                      : 'border-border-default bg-bg-elevated hover:bg-bg-elevated/70'
                  }`}
                >
                  <Sparkles className="w-5 h-5 mb-1.5" />
                  <span className="text-xs font-bold block">New Approach</span>
                </button>

                <button
                  type="button"
                  onClick={() => setInspiration('improve_existing')}
                  className={`flex flex-col items-center justify-center p-3 rounded-lg border text-center transition-all ${
                    inspiration === 'improve_existing'
                      ? 'border-accent-blue bg-accent-blue/5 text-accent-blue'
                      : 'border-border-default bg-bg-elevated hover:bg-bg-elevated/70'
                  }`}
                >
                  <TrendingUp className="w-5 h-5 mb-1.5" />
                  <span className="text-xs font-bold block">Improve Existing</span>
                </button>

                <button
                  type="button"
                  onClick={() => setInspiration('fix_weakness')}
                  className={`flex flex-col items-center justify-center p-3 rounded-lg border text-center transition-all ${
                    inspiration === 'fix_weakness'
                      ? 'border-accent-blue bg-accent-blue/5 text-accent-blue'
                      : 'border-border-default bg-bg-elevated hover:bg-bg-elevated/70'
                  }`}
                >
                  <ShieldAlert className="w-5 h-5 mb-1.5" />
                  <span className="text-xs font-bold block">Fix Weakness</span>
                </button>
              </div>
            </div>

            {/* Improving Existing Strategy */}
            {inspiration === 'improve_existing' && (
              <div className="space-y-2 animate-in slide-in-from-top-2 duration-200">
                <Label className="text-sm font-semibold text-text-primary">
                  Select Existing Strategy
                </Label>
                <Select value={existingStrategyId} onValueChange={setExistingStrategyId}>
                  <SelectTrigger className="bg-bg-elevated border-border-default text-text-primary">
                    <SelectValue placeholder="Choose a strategy to analyze" />
                  </SelectTrigger>
                  <SelectContent className="bg-bg-surface border-border-default text-text-primary">
                    {strategiesList.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name} (V{s.version})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* Asset Class & Pairs */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-sm font-semibold text-text-primary">Asset Class</Label>
                <Select value={assetClass} onValueChange={setAssetClass}>
                  <SelectTrigger className="bg-bg-elevated border-border-default text-text-primary">
                    <SelectValue placeholder="Asset Class" />
                  </SelectTrigger>
                  <SelectContent className="bg-bg-surface border-border-default text-text-primary">
                    <SelectItem value="crypto">Crypto</SelectItem>
                    <SelectItem value="forex">Forex</SelectItem>
                    <SelectItem value="gold">Gold</SelectItem>
                    <SelectItem value="stock">Stock</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label className="text-sm font-semibold text-text-primary">Trading Pairs</Label>
                <Input
                  value={pairsText}
                  onChange={(e) => setPairsText(e.target.value)}
                  placeholder="BTCUSDT, ETHUSDT"
                  className="bg-bg-elevated border-border-default text-text-primary focus:border-accent-blue"
                />
              </div>
            </div>

            {/* Sessions */}
            <div className="space-y-2.5">
              <Label className="text-xs font-semibold text-text-secondary uppercase tracking-wider">
                Sessions Target
              </Label>
              <div className="flex gap-2">
                {['NY', 'LDN', 'ASIA'].map((sess) => {
                  const isSelected = selectedSessions.includes(sess);
                  return (
                    <Button
                      key={sess}
                      type="button"
                      variant="outline"
                      onClick={() => toggleSession(sess)}
                      className={`h-9 font-semibold text-xs rounded-lg flex-1 ${
                        isSelected
                          ? 'bg-accent-blue text-bg-base border-transparent hover:bg-accent-blue/95'
                          : 'border-border-default bg-bg-elevated hover:bg-bg-elevated/70 text-text-secondary'
                      }`}
                    >
                      {sess}
                    </Button>
                  );
                })}
              </div>
            </div>

            {/* Expected RR */}
            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <Label className="text-sm font-semibold text-text-primary">
                  Desired Minimum Risk-to-Reward Ratio (R:R)
                </Label>
                <span className="font-mono text-accent-blue font-bold text-sm bg-accent-blue/10 px-2 py-0.5 rounded">
                  {targetRr.toFixed(1)}R
                </span>
              </div>
              <Input
                type="number"
                step="0.5"
                min="1.0"
                max="15.0"
                value={targetRr}
                onChange={(e) => setTargetRr(parseFloat(e.target.value) || 2.0)}
                className="bg-bg-elevated border-border-default text-text-primary focus:border-accent-blue font-mono"
              />
            </div>

            {/* Custom parameters/notes */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold text-text-primary">
                Human Researcher Notes (Optional)
              </Label>
              <textarea
                placeholder="E.g., I want a trend-following continuation model during NY open. Use EMA or ATR indicators. Focus on entry triggers."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={4}
                className="flex min-h-[80px] w-full rounded-md border border-border-default bg-bg-elevated px-3 py-2 text-sm text-text-primary placeholder:text-text-secondary focus:border-accent-blue focus:outline-none focus:ring-1 focus:ring-accent-blue disabled:cursor-not-allowed disabled:opacity-50"
              />
            </div>
          </div>

          <div className="border-t border-border-default pt-4 flex items-center justify-between gap-3 mt-6">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              className="border border-border-default text-text-secondary hover:bg-bg-elevated"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-bold shadow-lg shadow-accent-blue/10 flex-1"
            >
              <Sparkles className="w-4 h-4 mr-2" />
              Generate Draft Hypothesis
            </Button>
          </div>
        </form>
      )}
    </SheetContent>
  );
}
