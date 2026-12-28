import { AssetClass, SignalStatus, SignalType, SignalOutcome, EarlyExitReason, Session } from '@quant-os/shared-types';
import { MIN_RR_TO_GENERATE } from '@quant-os/shared-utils';
import { z } from 'zod';

export const CreateSignalBody = z.object({
  strategy_id: z.string().uuid(),
  asset_class: z.nativeEnum(AssetClass),
  pair: z.string().min(1),
  type: z.nativeEnum(SignalType),
  entry_price: z.number().positive(),
  sl_price: z.number().positive(),
  tp_price: z.number().positive(),
  direction: z.enum(['long', 'short']),
  asset_class_spread: z.number().optional().nullable(),
  market_regime: z.string().optional().nullable(),
  htf_bias: z.string().optional().nullable(),
  news_impact_level: z.string().optional().nullable(),
  ai_confidence: z.number().optional().nullable(),
  ai_market_summary: z.string().optional().nullable(),
  ai_exit_analysis: z.string().optional().nullable(),
  human_notes: z.string().optional().nullable(),
  status: z.nativeEnum(SignalStatus).optional(),
  outcome: z.nativeEnum(SignalOutcome).optional(),
  actual_rr: z.number().optional().nullable(),
  actual_pnl: z.number().optional().nullable(),
  close_price: z.number().optional().nullable(),
  session: z.nativeEnum(Session).optional(),
  max_favorable_r: z.number().optional().nullable(),
  max_adverse_r: z.number().optional().nullable(),
  triggered_at: z.string().optional(),
  executed_at: z.string().optional().nullable(),
  closed_at: z.string().optional().nullable(),
}).refine((data) => {
  if (data.direction === 'long') {
    return data.tp_price > data.entry_price && data.sl_price < data.entry_price;
  } else {
    return data.tp_price < data.entry_price && data.sl_price > data.entry_price;
  }
}, {
  message: 'Invalid price structure for the given direction. For long: tp > entry > sl. For short: tp < entry < sl.',
  path: ['tp_price'],
}).refine((data) => {
  const risk = Math.abs(data.entry_price - data.sl_price);
  const reward = Math.abs(data.tp_price - data.entry_price);
  const rr = reward / risk;
  return rr >= MIN_RR_TO_GENERATE;
}, {
  message: `Planned Risk-to-Reward (RR) ratio must be at least ${MIN_RR_TO_GENERATE}.`,
  path: ['tp_price'],
});

export const UpdateSignalStatusBody = z.object({
  status: z.nativeEnum(SignalStatus),
  human_notes: z.string().optional().nullable(),
});

export const RecordOutcomeBody = z.object({
  outcome: z.nativeEnum(SignalOutcome),
  actual_pnl: z.number().optional().nullable(),
  // Result in R after costs; worked out from close_price when left out.
  actual_rr: z.number().finite().optional().nullable(),
  human_notes: z.string().optional().nullable(),
  close_price: z.number().positive().optional().nullable(),
});

export const EarlyExitBody = z.object({
  exit_price: z.number().positive(),
  reason: z.nativeEnum(EarlyExitReason),
  zone_type: z.string(),
  human_notes: z.string().optional().nullable(),
});

export const NotTakenBody = z.object({
  reason: z.enum(['missed', 'chose_skip']),
  notes: z.string().optional().nullable(),
});

export const SignalsQueryParams = z.object({
  status: z.nativeEnum(SignalStatus).optional(),
  outcome: z.nativeEnum(SignalOutcome).optional(),
  pair: z.string().optional(),
  strategy_id: z.string().uuid().optional(),
  type: z.nativeEnum(SignalType).optional(),
  date_from: z.string().optional(),
  date_to: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(1000).default(20),
  sort: z.string().optional(),
  lastId: z.string().uuid().optional(),
});

export const ManualValidateBody = z.object({
  exit_correct: z.boolean().optional(),
  skip_validated: z.boolean().optional(),
  notes: z.string().optional().nullable(),
}).refine(
  (data) => data.exit_correct !== undefined || data.skip_validated !== undefined,
  { message: 'At least one of exit_correct or skip_validated must be provided.' }
);

export type CreateSignalBodyType = z.infer<typeof CreateSignalBody>;
export type UpdateSignalStatusBodyType = z.infer<typeof UpdateSignalStatusBody>;
export type RecordOutcomeBodyType = z.infer<typeof RecordOutcomeBody>;
export type EarlyExitBodyType = z.infer<typeof EarlyExitBody>;
export type NotTakenBodyType = z.infer<typeof NotTakenBody>;
export type SignalsQueryParamsType = z.infer<typeof SignalsQueryParams>;
export type ManualValidateBodyType = z.infer<typeof ManualValidateBody>;
