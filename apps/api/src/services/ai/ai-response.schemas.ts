import { z } from 'zod';

// ─── SignalAnalysisResult schema ──────────────────────────────────────────────

export const SignalAnalysisResultSchema = z.object({
  confidence: z.number().min(0).max(100),
  summary: z.string().min(1),
  risk_factors: z.array(z.string()),
  supporting_factors: z.array(z.string()),
  recommendation: z.enum(['take', 'skip', 'wait']),
  reasoning: z.string().min(1),
});

// ─── EarlyExitAnalysisResult schema ──────────────────────────────────────────

export const EarlyExitAnalysisResultSchema = z.object({
  exit_quality: z.enum(['excellent', 'good', 'neutral', 'poor', 'mistake']),
  lesson: z.string().min(1),
  pattern_match: z.string().nullable(),
  full_analysis: z.string().min(1),
});

// ─── AIInsight schema ─────────────────────────────────────────────────────────

export const AIInsightSchema = z.object({
  category: z.enum(['session', 'pair', 'r_factor', 'exit_pattern', 'skip_pattern', 'timing', 'general']),
  severity: z.enum(['positive', 'neutral', 'warning', 'critical']),
  title: z.string().min(1),
  detail: z.string().min(1),
  data_points: z.number().int().min(0),
  action_recommended: z.string().nullable(),
});

export const AIInsightsArraySchema = z.array(AIInsightSchema);

// ─── StrategyDraftResponse schema ──────────────────────────────────────────

export const StrategyDraftResponseSchema = z.object({
  name: z.string().min(1),
  hypothesis: z.string().min(1),
  entry_conditions: z.array(z.string()),
  exit_conditions: z.array(z.string()),
  session_recommendation: z.array(z.string()),
  pair_recommendation: z.array(z.string()),
  expected_rr: z.number().positive(),
  confidence_in_hypothesis: z.number().min(0).max(100),
  reasoning: z.string().min(1),
  warnings: z.array(z.string()),
  rules_json_draft: z.record(z.unknown()),
});
