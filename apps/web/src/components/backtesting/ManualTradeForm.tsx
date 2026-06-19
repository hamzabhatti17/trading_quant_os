'use client';

import { useMemo, useState } from 'react';
import { AssetClass, SignalOutcome, SignalType, Strategy } from '@quant-os/shared-types';
import { Plus, TrendingUp, TrendingDown, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { post } from '@/lib/api';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

const ASSET_CLASSES: AssetClass[] = [
  AssetClass.crypto,
  AssetClass.forex,
  AssetClass.gold,
  AssetClass.stock,
];

const OUTCOMES: SignalOutcome[] = [
  SignalOutcome.win,
  SignalOutcome.loss,
  SignalOutcome.breakeven,
  SignalOutcome.early_exit,
  SignalOutcome.expired,
];

interface ManualTradeFormProps {
  strategies: Strategy[];
  selectedStrategy: Strategy | null;
  defaultPair?: string;
  defaultTimeframe?: string;
  onCreated?: (signalId: string) => void;
  trigger?: React.ReactNode;
}

interface FormState {
  strategyId: string;
  pair: string;
  direction: 'long' | 'short';
  entryPrice: string;
  slPrice: string;
  tpPrice: string;
  assetClass: AssetClass;
  outcome: SignalOutcome;
  notes: string;
}

function getInitialState(strategy: Strategy | null, defaultPair?: string): FormState {
  return {
    strategyId: strategy?.id ?? '',
    pair: defaultPair ?? strategy?.supported_pairs?.[0] ?? '',
    direction: 'long',
    entryPrice: '',
    slPrice: '',
    tpPrice: '',
    assetClass: strategy?.asset_classes?.[0] ?? AssetClass.crypto,
    outcome: SignalOutcome.win,
    notes: '',
  };
}

function toNumber(value: string): number {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : NaN;
}

export function ManualTradeForm({
  strategies,
  selectedStrategy,
  defaultPair,
  defaultTimeframe: _defaultTimeframe,
  onCreated,
  trigger,
}: ManualTradeFormProps) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState<FormState>(() => getInitialState(selectedStrategy, defaultPair));

  const activeStrategy = useMemo(
    () => strategies.find((s) => s.id === form.strategyId) ?? null,
    [strategies, form.strategyId]
  );

  const availablePairs = activeStrategy?.supported_pairs ?? [];
  const availableAssetClasses = activeStrategy?.asset_classes ?? ASSET_CLASSES;

  const entry = toNumber(form.entryPrice);
  const sl = toNumber(form.slPrice);
  const tp = toNumber(form.tpPrice);

  const validation = useMemo(() => {
    if (!form.strategyId) return 'Pick a strategy';
    if (!form.pair) return 'Pair is required';
    if (!Number.isFinite(entry) || entry <= 0) return 'Entry must be > 0';
    if (!Number.isFinite(sl) || sl <= 0) return 'Stop loss must be > 0';
    if (!Number.isFinite(tp) || tp <= 0) return 'Take profit must be > 0';

    if (form.direction === 'long') {
      if (!(tp > entry)) return 'For long, TP must be > entry';
      if (!(sl < entry)) return 'For long, SL must be < entry';
    } else {
      if (!(tp < entry)) return 'For short, TP must be < entry';
      if (!(sl > entry)) return 'For short, SL must be > entry';
    }

    const risk = Math.abs(entry - sl);
    const reward = Math.abs(tp - entry);
    const rr = reward / risk;
    const minRr = activeStrategy?.min_rr_to_generate ?? 2;
    if (rr < minRr) {
      return `Planned RR (${rr.toFixed(2)}) is below strategy minimum (${minRr})`;
    }

    return null;
  }, [form, entry, sl, tp, activeStrategy]);

  const plannedRr = useMemo(() => {
    if (!Number.isFinite(entry) || !Number.isFinite(sl) || !Number.isFinite(tp)) return null;
    if (sl === entry) return null;
    const risk = Math.abs(entry - sl);
    if (risk === 0) return null;
    return Math.abs(tp - entry) / risk;
  }, [entry, sl, tp]);

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const reset = () => {
    setForm(getInitialState(selectedStrategy, defaultPair));
  };

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setForm(getInitialState(selectedStrategy, defaultPair));
    }
    setOpen(next);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (validation) {
      toast.error(validation);
      return;
    }

    setSubmitting(true);
    try {
      const closedAt = new Date().toISOString();
      const response = await post<{ id: string }>('/signals', {
        strategy_id: form.strategyId,
        asset_class: form.assetClass,
        pair: form.pair,
        type: SignalType.backtest,
        entry_price: entry,
        sl_price: sl,
        tp_price: tp,
        direction: form.direction,
        planned_rr: plannedRr,
        status:
          form.outcome === SignalOutcome.win ? 'ClosedWin'
            : form.outcome === SignalOutcome.loss ? 'ClosedLoss'
            : form.outcome === SignalOutcome.breakeven ? 'ClosedBreakeven'
            : form.outcome === SignalOutcome.early_exit ? 'ClosedEarlyExit'
            : 'Expired',
        outcome: form.outcome,
        actual_rr: form.outcome === SignalOutcome.win ? plannedRr
          : form.outcome === SignalOutcome.loss ? -1
          : 0,
        triggered_at: closedAt,
        executed_at: closedAt,
        closed_at: closedAt,
        human_notes: form.notes || `Manual backtest trade · RR ${plannedRr?.toFixed(2)}`,
      });

      toast.success('Trade added', {
        description: `${form.pair} ${form.direction.toUpperCase()} · ${form.outcome}`,
      });

      onCreated?.(response.id);
      setOpen(false);
      reset();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to add trade';
      toast.error('Could not add trade', { description: message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <div onClick={() => handleOpenChange(true)} className="inline-block">
        {trigger ?? (
          <Button
            type="button"
            variant="outline"
            className="border-border-default bg-bg-elevated text-text-primary hover:border-accent-blue/50 hover:text-accent-blue"
          >
            <Plus className="w-4 h-4" />
            Add Manual Trade
          </Button>
        )}
      </div>
      <DialogContent className="bg-bg-surface border-border-default text-text-primary max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plus className="w-4 h-4 text-accent-blue" />
            Add Manual Trade
          </DialogTitle>
          <DialogDescription className="text-text-secondary">
            Log a closed backtest trade directly. It will appear in the Signals list
            and feed your stats immediately.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Strategy + Asset class */}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label className="text-xs text-text-secondary">Strategy</Label>
              <Select
                value={form.strategyId || undefined}
                onValueChange={(v) => setField('strategyId', v)}
              >
                <SelectTrigger className="bg-bg-elevated border-border-default h-9 text-xs">
                  <SelectValue placeholder="Pick strategy" />
                </SelectTrigger>
                <SelectContent>
                  {strategies.length === 0 ? (
                    <SelectItem value="__none__" disabled>
                      No strategies
                    </SelectItem>
                  ) : (
                    strategies.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name} · v{s.version}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-text-secondary">Asset class</Label>
              <Select
                value={form.assetClass}
                onValueChange={(v) => setField('assetClass', v as AssetClass)}
              >
                <SelectTrigger className="bg-bg-elevated border-border-default h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {availableAssetClasses.map((ac) => (
                    <SelectItem key={ac} value={ac}>
                      {ac}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Pair + Direction */}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label className="text-xs text-text-secondary">Pair</Label>
              <Select value={form.pair} onValueChange={(v) => setField('pair', v)}>
                <SelectTrigger className="bg-bg-elevated border-border-default h-9 text-xs font-mono">
                  <SelectValue placeholder="BTC/USDT" />
                </SelectTrigger>
                <SelectContent>
                  {availablePairs.length === 0 ? (
                    <SelectItem value="__none__" disabled>
                      No pairs
                    </SelectItem>
                  ) : (
                    availablePairs.map((p) => (
                      <SelectItem key={p} value={p} className="font-mono">
                        {p}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-text-secondary">Direction</Label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setField('direction', 'long')}
                  className={cn(
                    'flex items-center justify-center gap-1.5 h-9 rounded-md border text-xs font-bold transition-colors',
                    form.direction === 'long'
                      ? 'bg-accent-green/15 border-accent-green/50 text-accent-green'
                      : 'bg-bg-elevated border-border-default text-text-secondary hover:border-accent-green/40'
                  )}
                >
                  <TrendingUp className="w-3.5 h-3.5" />
                  Long
                </button>
                <button
                  type="button"
                  onClick={() => setField('direction', 'short')}
                  className={cn(
                    'flex items-center justify-center gap-1.5 h-9 rounded-md border text-xs font-bold transition-colors',
                    form.direction === 'short'
                      ? 'bg-accent-orange/15 border-accent-orange/50 text-accent-orange'
                      : 'bg-bg-elevated border-border-default text-text-secondary hover:border-accent-orange/40'
                  )}
                >
                  <TrendingDown className="w-3.5 h-3.5" />
                  Short
                </button>
              </div>
            </div>
          </div>

          {/* Prices */}
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1.5">
              <Label className="text-xs text-text-secondary">Entry</Label>
              <Input
                type="number"
                step="any"
                value={form.entryPrice}
                onChange={(e) => setField('entryPrice', e.target.value)}
                placeholder="0.00"
                className="bg-bg-elevated border-border-default h-9 text-xs font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-accent-orange">Stop loss</Label>
              <Input
                type="number"
                step="any"
                value={form.slPrice}
                onChange={(e) => setField('slPrice', e.target.value)}
                placeholder="0.00"
                className="bg-bg-elevated border-border-default h-9 text-xs font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-accent-green">Take profit</Label>
              <Input
                type="number"
                step="any"
                value={form.tpPrice}
                onChange={(e) => setField('tpPrice', e.target.value)}
                placeholder="0.00"
                className="bg-bg-elevated border-border-default h-9 text-xs font-mono"
              />
            </div>
          </div>

          {/* Outcome */}
          <div className="space-y-1.5">
            <Label className="text-xs text-text-secondary">Outcome</Label>
            <Select
              value={form.outcome}
              onValueChange={(v) => setField('outcome', v as SignalOutcome)}
            >
              <SelectTrigger className="bg-bg-elevated border-border-default h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {OUTCOMES.map((o) => (
                  <SelectItem key={o} value={o}>
                    {o}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Notes */}
          <div className="space-y-1.5">
            <Label className="text-xs text-text-secondary">Notes (optional)</Label>
            <Input
              value={form.notes}
              onChange={(e) => setField('notes', e.target.value)}
              placeholder="Why this trade worked / failed…"
              className="bg-bg-elevated border-border-default h-9 text-xs"
            />
          </div>

          {/* Computed summary */}
          <div className="flex items-center justify-between p-2.5 rounded-md bg-bg-elevated border border-border-default">
            <span className="text-[11px] text-text-secondary uppercase tracking-wider">
              Planned RR
            </span>
            <span
              className={cn(
                'text-sm font-mono font-bold',
                plannedRr !== null ? 'text-accent-blue' : 'text-text-secondary'
              )}
            >
              {plannedRr !== null ? `1 : ${plannedRr.toFixed(2)}` : '—'}
            </span>
          </div>

          {validation && (
            <p className="text-[11px] text-accent-orange">{validation}</p>
          )}

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={submitting}
              className="border-border-default bg-bg-elevated text-text-primary"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!!validation || submitting}
              className="bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-bold"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Saving…
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  Add Trade
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
