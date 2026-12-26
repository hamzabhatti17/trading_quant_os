'use client';

import React, { useEffect } from 'react';
import { Resolver, SubmitHandler, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AssetClass, Strategy } from '@quant-os/shared-types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { toast } from 'sonner';
import { Info, Save, Plus, ShieldAlert, Cpu } from 'lucide-react';
import { patch, post } from '@/lib/api';

const PAIRS_BY_CLASS: Record<AssetClass, string[]> = {
  [AssetClass.crypto]: ['BTCUSDT', 'BTCUSD', 'PAXGUSDT', 'ETHUSDT', 'SOLUSDT'],
  [AssetClass.forex]: ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD'],
  [AssetClass.gold]: ['XAUUSD'],
  [AssetClass.stock]: ['NASDAQ', 'SP500', 'DAX', 'FTSE100'],
};

const DEFAULT_RULES = {
  timeframes: ['1H', '15M'],
  indicators: ['ATR', 'EMA'],
  parameters: {
    sweep_multiplier: 1.05
  }
};

const rulesJsonSchema = z.record(z.unknown());

function parseRulesJson(value: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('Rules must be valid JSON syntax');
  }

  return rulesJsonSchema.parse(parsed);
}

const formSchema = z.object({
  name: z.string().min(1, 'Strategy name is required'),
  description: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  asset_classes: z.array(z.nativeEnum(AssetClass)).min(1, 'Select at least one asset class'),
  supported_pairs: z.array(z.string()).min(1, 'Select at least one trading pair'),
  sessions: z.array(z.string()).optional().nullable(),
  min_rr_to_generate: z.coerce.number().min(2.0, 'Minimum Risk-to-Reward ratio is 2.0'),
  preferred_rr: z.coerce.number().min(2.0, 'Preferred Risk-to-Reward ratio must be at least 2.0'),
  signal_expiry_minutes: z.coerce.number().int().positive('Expiry minutes must be a positive integer'),
  min_winrate: z.coerce.number().min(0, 'Winrate cannot be negative').max(100, 'Winrate cannot exceed 100'),
  min_profit_factor: z.coerce.number().positive('Profit factor must be positive'),
  max_drawdown: z.coerce.number().min(0, 'Max drawdown cannot be negative').max(100, 'Max drawdown cannot exceed 100'),
  early_exit_allowed: z.boolean().default(true),
  r_capture_threshold: z.coerce.number().min(0).max(1).default(0.65),
  rules_json: z.string().refine((val) => {
    try {
      parseRulesJson(val);
      return true;
    } catch {
      return false;
    }
  }, 'Rules must be valid JSON syntax'),
  versioning_note: z.string().optional().nullable(),
});

type FormValues = z.infer<typeof formSchema>;

interface StrategyFormProps {
  strategy?: Strategy | null;
  onSuccess: () => void;
  onClose: () => void;
}

export function StrategyForm({ strategy, onSuccess, onClose }: StrategyFormProps) {
  const isEdit = !!strategy;

  const defaultValues: FormValues = {
    name: strategy?.name || '',
    description: strategy?.description || '',
    notes: strategy?.notes || '',
    asset_classes: strategy?.asset_classes || [AssetClass.crypto],
    supported_pairs: strategy?.supported_pairs || ['BTCUSDT'],
    sessions: strategy?.sessions || ['London', 'New York'],
    min_rr_to_generate: strategy?.min_rr_to_generate || 2.0,
    preferred_rr: strategy?.preferred_rr || 3.0,
    signal_expiry_minutes: strategy?.signal_expiry_minutes || 240,
    min_winrate: strategy?.min_winrate ? Math.round(strategy.min_winrate * 100) : 45,
    min_profit_factor: strategy?.min_profit_factor || 1.4,
    max_drawdown: strategy?.max_drawdown ? Math.round(strategy.max_drawdown * 100) : 20,
    early_exit_allowed: strategy?.early_exit_allowed ?? true,
    r_capture_threshold: strategy?.r_capture_threshold ?? 0.65,
    rules_json: strategy?.rules_json 
      ? JSON.stringify(strategy.rules_json, null, 2)
      : JSON.stringify(DEFAULT_RULES, null, 2),
    versioning_note: '',
  };

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema) as unknown as Resolver<FormValues>,
    defaultValues,
  });

  const selectedAssetClasses = watch('asset_classes') || [];
  const selectedPairs = watch('supported_pairs') || [];
  const selectedSessions = watch('sessions') || [];

  // Update supported pairs when asset class changes
  useEffect(() => {
    // Collect all valid pairs for selected classes
    const validPairs = selectedAssetClasses.flatMap((c) => PAIRS_BY_CLASS[c]);
    
    // Filter out pairs that are no longer valid for the selected asset classes
    const updatedPairs = selectedPairs.filter((p) => validPairs.includes(p));
    
    // If no valid pairs remain, default to the first one available
    if (updatedPairs.length === 0 && validPairs.length > 0) {
      const firstPair = validPairs[0];
      setValue('supported_pairs', firstPair ? [firstPair] : []);
    } else {
      setValue('supported_pairs', updatedPairs);
    }
  }, [selectedAssetClasses, setValue]);

  const handleAssetClassToggle = (assetClass: AssetClass) => {
    if (selectedAssetClasses.includes(assetClass)) {
      if (selectedAssetClasses.length > 1) {
        setValue(
          'asset_classes',
          selectedAssetClasses.filter((c) => c !== assetClass)
        );
      }
    } else {
      setValue('asset_classes', [...selectedAssetClasses, assetClass]);
    }
  };

  const handlePairToggle = (pair: string) => {
    if (selectedPairs.includes(pair)) {
      if (selectedPairs.length > 1) {
        setValue(
          'supported_pairs',
          selectedPairs.filter((p) => p !== pair)
        );
      }
    } else {
      setValue('supported_pairs', [...selectedPairs, pair]);
    }
  };

  const handleSessionToggle = (session: string) => {
    if (selectedSessions.includes(session)) {
      setValue(
        'sessions',
        selectedSessions.filter((s) => s !== session)
      );
    } else {
      setValue('sessions', [...selectedSessions, session]);
    }
  };

  const onSubmit: SubmitHandler<FormValues> = async (values) => {
    try {
      const payload = {
        name: values.name,
        description: values.description || null,
        notes: values.notes || null,
        asset_classes: values.asset_classes,
        supported_pairs: values.supported_pairs,
        sessions: values.sessions || [],
        min_rr_to_generate: Number(values.min_rr_to_generate),
        preferred_rr: Number(values.preferred_rr),
        signal_expiry_minutes: Math.round(Number(values.signal_expiry_minutes)),
        min_winrate: Number(values.min_winrate) / 100, // convert back to decimal
        min_profit_factor: Number(values.min_profit_factor),
        max_drawdown: Number(values.max_drawdown) / 100, // convert back to decimal
        early_exit_allowed: values.early_exit_allowed,
        r_capture_threshold: Number(values.r_capture_threshold),
        rules_json: parseRulesJson(values.rules_json),
        ...(isEdit && { versioning_note: values.versioning_note || null }),
      };

      const savedStrategy = isEdit
        ? await patch<Strategy>(`/strategies/${strategy.id}`, payload)
        : await post<Strategy>('/strategies', payload);
      
      if (isEdit) {
        if (savedStrategy.version > strategy.version) {
          toast.success(`New strategy version created: V${savedStrategy.version}`);
        } else {
          toast.success('Strategy updated successfully');
        }
      } else {
        toast.success('Strategy created successfully');
      }

      onSuccess();
      onClose();
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : 'An error occurred while saving the strategy';
      toast.error(errMsg);
    }
  };

  // Determine which pairs to show based on selected asset classes
  const availablePairs = selectedAssetClasses.flatMap((c) => 
    PAIRS_BY_CLASS[c].map((pair) => ({ pair, assetClass: c }))
  );

  return (
    <SheetContent className="w-full sm:max-w-2xl overflow-y-auto bg-bg-surface border-border-default text-text-primary custom-scrollbar h-full flex flex-col justify-between p-0">
      <div>
        <SheetHeader className="p-6 border-b border-border-default bg-bg-base/50">
          <SheetTitle className="text-xl font-bold flex items-center gap-2 text-text-primary">
            <Cpu className="w-5 h-5 text-accent-blue" />
            {isEdit ? `Edit Strategy: ${strategy?.name}` : 'Create New Strategy'}
          </SheetTitle>
          <SheetDescription className="text-text-secondary text-sm">
            {isEdit
              ? 'Modify rules and parameters. Adjusting asset configurations or logic rules will automatically generate a new version.'
              : 'Define a new systematic trading strategy. All strategies start in Draft state.'}
          </SheetDescription>
        </SheetHeader>

        <form id="strategy-form" onSubmit={handleSubmit(onSubmit)} className="p-6 space-y-8">
          {/* BASIC INFO */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-accent-blue border-b border-border-default pb-1">
              Basic Info
            </h3>
            
            <div className="space-y-2">
              <Label htmlFor="name" className="text-xs font-semibold text-text-secondary">
                Strategy Name <span className="text-accent-orange">*</span>
              </Label>
              <Input
                id="name"
                {...register('name')}
                placeholder="e.g. Liquidity Sweep V1"
                className="bg-bg-elevated border-border-default focus:border-accent-blue text-text-primary"
              />
              {errors.name && (
                <p className="text-xs text-accent-orange font-medium">{errors.name.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="description" className="text-xs font-semibold text-text-secondary">
                Description
              </Label>
              <textarea
                id="description"
                {...register('description')}
                placeholder="Explain the strategy objective, logic, and timeline..."
                rows={3}
                className="w-full rounded-md bg-bg-elevated border border-border-default p-2 text-sm text-text-primary focus:border-accent-blue focus:outline-none"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="notes" className="text-xs font-semibold text-text-secondary">
                Developer Notes / Checklist
              </Label>
              <textarea
                id="notes"
                {...register('notes')}
                placeholder="Any special notes or validation checklist for this setup..."
                rows={2}
                className="w-full rounded-md bg-bg-elevated border border-border-default p-2 text-sm text-text-primary focus:border-accent-blue focus:outline-none"
              />
            </div>
          </div>

          {/* ASSET CONFIGURATION */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-accent-blue border-b border-border-default pb-1">
              Asset Configuration
            </h3>

            <div className="space-y-3">
              <Label className="text-xs font-semibold text-text-secondary block">
                Asset Classes <span className="text-accent-orange">*</span>
              </Label>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {Object.values(AssetClass).map((ac) => {
                  const isChecked = selectedAssetClasses.includes(ac);
                  return (
                    <button
                      key={ac}
                      type="button"
                      onClick={() => handleAssetClassToggle(ac)}
                      className={`flex items-center justify-between p-3 rounded-lg border text-sm font-medium transition-all ${
                        isChecked
                          ? 'border-accent-blue bg-accent-blue/10 text-accent-blue shadow-md shadow-accent-blue/5'
                          : 'border-border-default bg-bg-elevated text-text-secondary hover:border-text-secondary hover:text-text-primary'
                      }`}
                    >
                      <span className="capitalize">{ac}</span>
                      <input
                        type="checkbox"
                        checked={isChecked}
                        readOnly
                        className="rounded border-border-default text-accent-blue focus:ring-accent-blue accent-accent-blue h-3.5 w-3.5"
                      />
                    </button>
                  );
                })}
              </div>
              {errors.asset_classes && (
                <p className="text-xs text-accent-orange font-medium">{errors.asset_classes.message}</p>
              )}
            </div>

            <div className="space-y-3">
              <Label className="text-xs font-semibold text-text-secondary block">
                Supported Pairs <span className="text-accent-orange">*</span>
              </Label>
              <div className="flex flex-wrap gap-2">
                {availablePairs.map(({ pair, assetClass }) => {
                  const isChecked = selectedPairs.includes(pair);
                  return (
                    <button
                      key={pair}
                      type="button"
                      onClick={() => handlePairToggle(pair)}
                      className={`px-3 py-1.5 rounded-full border text-xs font-medium transition-all flex items-center gap-1.5 ${
                        isChecked
                          ? 'border-accent-blue bg-accent-blue/20 text-accent-blue'
                          : 'border-border-default bg-bg-elevated text-text-secondary hover:border-text-secondary'
                      }`}
                    >
                      <span className="capitalize opacity-60 text-[10px] bg-bg-base px-1.5 py-0.5 rounded">
                        {assetClass}
                      </span>
                      <span>{pair}</span>
                    </button>
                  );
                })}
              </div>
              {errors.supported_pairs && (
                <p className="text-xs text-accent-orange font-medium">{errors.supported_pairs.message}</p>
              )}
            </div>
          </div>

          {/* SESSION RULES */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-accent-blue border-b border-border-default pb-1">
              Session Rules
            </h3>
            
            <div className="space-y-3">
              <Label className="text-xs font-semibold text-text-secondary block">
                Execution Sessions
              </Label>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {['London', 'New York', 'Asian', 'Any'].map((session) => {
                  const isChecked = selectedSessions.includes(session);
                  return (
                    <button
                      key={session}
                      type="button"
                      onClick={() => handleSessionToggle(session)}
                      className={`flex items-center justify-between p-3 rounded-lg border text-sm font-medium transition-all ${
                        isChecked
                          ? 'border-accent-green bg-accent-green/10 text-accent-green'
                          : 'border-border-default bg-bg-elevated text-text-secondary hover:border-text-secondary hover:text-text-primary'
                      }`}
                    >
                      <span>{session}</span>
                      <input
                        type="checkbox"
                        checked={isChecked}
                        readOnly
                        className="rounded border-border-default text-accent-green focus:ring-accent-green accent-accent-green h-3.5 w-3.5"
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* RISK CONFIGURATION */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-accent-blue border-b border-border-default pb-1">
              Risk Configuration
            </h3>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="min_rr_to_generate" className="text-xs font-semibold text-text-secondary">
                  Min RR to Generate
                </Label>
                <div className="relative">
                  <Input
                    id="min_rr_to_generate"
                    type="number"
                    step="0.1"
                    {...register('min_rr_to_generate')}
                    className="bg-bg-elevated border-border-default text-text-primary focus:border-accent-blue pr-8"
                  />
                  <span className="absolute right-3 top-2.5 text-xs text-text-secondary font-mono">R</span>
                </div>
                {errors.min_rr_to_generate && (
                  <p className="text-xs text-accent-orange font-medium">{errors.min_rr_to_generate.message}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="preferred_rr" className="text-xs font-semibold text-text-secondary">
                  Preferred RR
                </Label>
                <div className="relative">
                  <Input
                    id="preferred_rr"
                    type="number"
                    step="0.1"
                    {...register('preferred_rr')}
                    className="bg-bg-elevated border-border-default text-text-primary focus:border-accent-blue pr-8"
                  />
                  <span className="absolute right-3 top-2.5 text-xs text-text-secondary font-mono">R</span>
                </div>
                {errors.preferred_rr && (
                  <p className="text-xs text-accent-orange font-medium">{errors.preferred_rr.message}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="signal_expiry_minutes" className="text-xs font-semibold text-text-secondary">
                  Expiry Duration (mins)
                </Label>
                <Input
                  id="signal_expiry_minutes"
                  type="number"
                  {...register('signal_expiry_minutes')}
                  className="bg-bg-elevated border-border-default text-text-primary focus:border-accent-blue"
                />
                {errors.signal_expiry_minutes && (
                  <p className="text-xs text-accent-orange font-medium">{errors.signal_expiry_minutes.message}</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 pt-2">
              <div className="flex items-center justify-between p-3 rounded-lg border border-border-default bg-bg-elevated">
                <div className="space-y-0.5">
                  <Label htmlFor="early_exit_allowed" className="text-sm font-semibold text-text-primary">
                    Allow Early Exit
                  </Label>
                  <p className="text-xs text-text-secondary">AI exits positions early if structure changes</p>
                </div>
                <input
                  id="early_exit_allowed"
                  type="checkbox"
                  defaultChecked={defaultValues.early_exit_allowed ?? true}
                  onChange={(e) => setValue('early_exit_allowed', e.target.checked)}
                  className="rounded border-border-default text-accent-blue focus:ring-accent-blue accent-accent-blue h-4 w-4"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="r_capture_threshold" className="text-xs font-semibold text-text-secondary">
                  R-Capture Threshold
                </Label>
                <div className="relative">
                  <Input
                    id="r_capture_threshold"
                    type="number"
                    step="0.05"
                    min="0"
                    max="1"
                    {...register('r_capture_threshold')}
                    className="bg-bg-elevated border-border-default text-text-primary focus:border-accent-blue pr-8"
                  />
                  <span className="absolute right-3 top-2.5 text-xs text-text-secondary font-mono">%</span>
                </div>
                {errors.r_capture_threshold && (
                  <p className="text-xs text-accent-orange font-medium">{errors.r_capture_threshold.message}</p>
                )}
              </div>
            </div>
          </div>

          {/* QUALIFICATION THRESHOLDS */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-accent-blue border-b border-border-default pb-1">
              Qualification Thresholds
            </h3>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="min_winrate" className="text-xs font-semibold text-text-secondary">
                  Min Win Rate (%)
                </Label>
                <div className="relative">
                  <Input
                    id="min_winrate"
                    type="number"
                    {...register('min_winrate')}
                    className="bg-bg-elevated border-border-default text-text-primary focus:border-accent-blue pr-8"
                  />
                  <span className="absolute right-3 top-2.5 text-xs text-text-secondary">%</span>
                </div>
                {errors.min_winrate && (
                  <p className="text-xs text-accent-orange font-medium">{errors.min_winrate.message}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="min_profit_factor" className="text-xs font-semibold text-text-secondary">
                  Min Profit Factor
                </Label>
                <Input
                  id="min_profit_factor"
                  type="number"
                  step="0.1"
                  {...register('min_profit_factor')}
                  className="bg-bg-elevated border-border-default text-text-primary focus:border-accent-blue"
                />
                {errors.min_profit_factor && (
                  <p className="text-xs text-accent-orange font-medium">{errors.min_profit_factor.message}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="max_drawdown" className="text-xs font-semibold text-text-secondary">
                  Max Drawdown (%)
                </Label>
                <div className="relative">
                  <Input
                    id="max_drawdown"
                    type="number"
                    {...register('max_drawdown')}
                    className="bg-bg-elevated border-border-default text-text-primary focus:border-accent-blue pr-8"
                  />
                  <span className="absolute right-3 top-2.5 text-xs text-text-secondary">%</span>
                </div>
                {errors.max_drawdown && (
                  <p className="text-xs text-accent-orange font-medium">{errors.max_drawdown.message}</p>
                )}
              </div>
            </div>
          </div>

          {/* STRATEGY RULES (JSON) */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-accent-blue border-b border-border-default pb-1">
              Strategy Rules (JSON)
            </h3>
            
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="rules_json" className="text-xs font-semibold text-text-secondary">
                  Technical Rules Configuration (JSON)
                </Label>
                <span className="text-[10px] text-accent-yellow bg-accent-yellow/10 px-2 py-0.5 rounded flex items-center gap-1">
                  <Info className="w-3 h-3" /> Full builder in v2
                </span>
              </div>
              <textarea
                id="rules_json"
                {...register('rules_json')}
                rows={8}
                className="w-full rounded-md font-mono bg-bg-base border border-border-default p-3 text-xs text-accent-blue focus:border-accent-blue focus:outline-none"
              />
              {errors.rules_json && (
                <p className="text-xs text-accent-orange font-medium">{errors.rules_json.message}</p>
              )}
            </div>
          </div>

          {/* VERSION HISTORY NOTE */}
          {isEdit && (
            <div className="space-y-4 bg-accent-orange/5 p-4 rounded-lg border border-accent-orange/20">
              <h3 className="text-xs font-bold text-accent-orange flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4" /> Editing Strategy V{strategy?.version}
              </h3>
              <div className="space-y-2">
                <Label htmlFor="versioning_note" className="text-xs font-semibold text-text-secondary block">
                  What changed in this update? <span className="text-accent-orange">*</span>
                </Label>
                <Input
                  id="versioning_note"
                  {...register('versioning_note')}
                  placeholder="e.g. Added SolUSDT, fine-tuned the sweep multipliers"
                  className="bg-bg-elevated border-border-default text-text-primary focus:border-accent-orange"
                />
              </div>
            </div>
          )}
        </form>
      </div>

      <div className="p-6 border-t border-border-default bg-bg-base/80 backdrop-blur flex items-center justify-end gap-3 sticky bottom-0 z-10">
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          className="border-border-default text-text-primary hover:bg-bg-elevated"
        >
          Cancel
        </Button>
        <Button
          type="submit"
          form="strategy-form"
          disabled={isSubmitting}
          className="bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-semibold shadow-md shadow-accent-blue/20"
        >
          {isSubmitting ? (
            <span className="flex items-center gap-1">Saving...</span>
          ) : isEdit ? (
            <span className="flex items-center gap-1.5"><Save className="w-4 h-4" /> Save Changes</span>
          ) : (
            <span className="flex items-center gap-1.5"><Plus className="w-4 h-4" /> Create Strategy</span>
          )}
        </Button>
      </div>
    </SheetContent>
  );
}
