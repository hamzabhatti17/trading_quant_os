import { StrategyStatus, AssetClass, CRYPTO_PAIRS, isTradablePair } from '@quant-os/shared-types';
import { z } from 'zod';

export const CreateStrategyBody = z.object({
  name: z.string().min(1),
  description: z.string().optional().nullable(),
  status: z.nativeEnum(StrategyStatus).optional(),
  rules_json: z.record(z.unknown()),
  asset_classes: z.array(z.nativeEnum(AssetClass)),
  supported_pairs: z.array(z.string().refine(isTradablePair, {
    message: `Only crypto pairs can be traded: ${CRYPTO_PAIRS.join(', ')}`,
  })),
  sessions: z.array(z.string()).optional().nullable(),
  min_rr_to_generate: z.number().positive(),
  preferred_rr: z.number().positive(),
  signal_expiry_minutes: z.number().int().positive(),
  min_winrate: z.number().min(0).max(1),
  min_profit_factor: z.number().positive(),
  max_drawdown: z.number().min(0).max(1),
  early_exit_allowed: z.boolean(),
  r_capture_threshold: z.number().min(0).max(1),
  parent_id: z.string().uuid().optional().nullable(),
  notes: z.string().optional().nullable(),
});

export const UpdateStrategyBody = CreateStrategyBody.partial().extend({
  versioning_note: z.string().optional().nullable(),
});

export const TransitionStatusBody = z.object({
  new_status: z.nativeEnum(StrategyStatus),
  notes: z.string().optional().nullable(),
});

/**
 * Build a case-insensitive lookup table from the StrategyStatus enum.
 * Matches both PascalCase ("Active") and lowercase/snake_case ("active",
 * "forward_testing") against the same enum member, then normalises to the
 * canonical PascalCase value before the SQL layer sees it.
 */
const _STRATEGY_STATUS_CANONICAL_BY_LOWER: Map<string, StrategyStatus> = ((): Map<string, StrategyStatus> => {
  const m = new Map<string, StrategyStatus>();
  for (const value of Object.values(StrategyStatus) as StrategyStatus[]) {
    m.set(value.toLowerCase(), value);
  }
  // Also support snake_case variants the engine commonly uses.
  const snakeAliases: Record<string, StrategyStatus> = {
    historical_passed: StrategyStatus.HistoricalPassed,
    forward_testing: StrategyStatus.ForwardTesting,
    live_approved: StrategyStatus.LiveApproved,
    under_review: StrategyStatus.UnderReview,
  };
  for (const [alias, canonical] of Object.entries(snakeAliases)) {
    m.set(alias, canonical);
  }
  return m;
})();

/**
 * Accepts either a single status (`?status=active`) or a comma-separated
 * list (`?status=forward_testing,active`). Tokens are matched
 * case-insensitively against the StrategyStatus enum, normalised to
 * canonical PascalCase, and the array is de-duplicated while preserving
 * the caller's order. Fastify's `qs` parser may also deliver an array if
 * the client uses `status=active&status=forward_testing`.
 */
const StrategyStatusFilter = z
  .preprocess(
    (value) => {
      if (value === undefined || value === null || value === '') return undefined;
      if (Array.isArray(value)) {
        return value.flatMap((v) =>
          typeof v === 'string' ? v.split(',') : [v]
        );
      }
      if (typeof value === 'string') {
        return value.split(',');
      }
      return [value];
    },
    z
      .array(z.string())
      .optional()
      .transform((tokens, ctx) => {
        if (!tokens) return undefined;
        const out: StrategyStatus[] = [];
        for (const raw of tokens) {
          const trimmed = raw.trim();
          if (!trimmed) continue;
          const canonical = _STRATEGY_STATUS_CANONICAL_BY_LOWER.get(trimmed.toLowerCase());
          if (!canonical) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Invalid status: ${trimmed}`,
            });
            return z.NEVER;
          }
          out.push(canonical);
        }
        return out.length > 0 ? out : undefined;
      }),
  )
  .transform((arr) => (arr ? Array.from(new Set(arr)) : undefined))
  .optional();

export const StrategiesQueryParams = z.object({
  status: StrategyStatusFilter,
  asset_class: z.nativeEnum(AssetClass).optional(),
  search: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  sort: z.string().optional(),
});

export type CreateStrategyBodyType = z.infer<typeof CreateStrategyBody>;
export type UpdateStrategyBodyType = z.infer<typeof UpdateStrategyBody>;
export type TransitionStatusBodyType = z.infer<typeof TransitionStatusBody>;
export type StrategiesQueryParamsType = z.infer<typeof StrategiesQueryParams>;
