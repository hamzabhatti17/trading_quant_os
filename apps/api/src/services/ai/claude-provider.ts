import Anthropic from '@anthropic-ai/sdk';

import { logger } from '../../utils/logger';
import { AppError, ErrorCode } from '../../utils/typed-errors';

import {
  AIInsight,
  EarlyExitAnalysisResult,
  EarlyExitContext,
  InsightsContext,
  SignalAnalysisContext,
  SignalAnalysisResult,
} from './ai-context.types';
import { IAIProvider } from './ai-provider.interface';
import {
  AIInsightsArraySchema,
  EarlyExitAnalysisResultSchema,
  SignalAnalysisResultSchema,
} from './ai-response.schemas';

// ─── Default safe fallbacks ───────────────────────────────────────────────────

const DEFAULT_SIGNAL_RESULT: SignalAnalysisResult = {
  confidence: 0,
  summary: 'AI analysis unavailable.',
  risk_factors: [],
  supporting_factors: [],
  recommendation: 'wait',
  reasoning: 'Analysis could not be completed due to an AI service error.',
};

const DEFAULT_EXIT_RESULT: EarlyExitAnalysisResult = {
  exit_quality: 'neutral',
  lesson: 'AI analysis unavailable.',
  pattern_match: null,
  full_analysis: 'Analysis could not be completed due to an AI service error.',
};

// ─── Provider ─────────────────────────────────────────────────────────────────

export class ClaudeProvider implements IAIProvider {
  private client: Anthropic;
  private maxTokens: number;
  private timeoutMs: number;

  constructor(apiKey: string, options: { maxTokens: number; timeoutMs: number }) {
    this.client = new Anthropic({
      apiKey,
      timeout: options.timeoutMs,
    });
    this.maxTokens = options.maxTokens;
    this.timeoutMs = options.timeoutMs;
  }

  // ─── analyzeSignal ──────────────────────────────────────────────────────────

  async analyzeSignal(context: SignalAnalysisContext): Promise<SignalAnalysisResult> {
    const systemPrompt = `You are a quantitative trading analyst for a personal trading system.
Your role is to assess signal quality based on structured data.
You must respond ONLY with valid JSON matching the SignalAnalysisResult schema.
Be concise and data-driven. Do not add markdown or extra text.

Schema:
{
  "confidence": number (0-100),
  "summary": string (2-3 sentences),
  "risk_factors": string[],
  "supporting_factors": string[],
  "recommendation": "take" | "skip" | "wait",
  "reasoning": string
}`;

    const userPrompt = `Analyze this trading signal:\n\n${JSON.stringify(context, null, 2)}`;

    const startMs = Date.now();
    try {
      const response = await this.client.messages.create({
        model: 'claude-opus-4-5',
        max_tokens: this.maxTokens,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      });

      const durationMs = Date.now() - startMs;
      const firstBlock = response.content[0];
      const rawText = firstBlock?.type === 'text' ? firstBlock.text : '';
      const inputTokens = response.usage?.input_tokens ?? 0;
      const outputTokens = response.usage?.output_tokens ?? 0;

      logger.info(
        { provider: 'claude', method: 'analyzeSignal', durationMs, inputTokens, outputTokens },
        'Claude AI call completed'
      );

      return this.parseSignalResult(rawText);
    } catch (err) {
      return this.handleError(err, 'analyzeSignal', DEFAULT_SIGNAL_RESULT);
    }
  }

  // ─── analyzeEarlyExit ───────────────────────────────────────────────────────

  async analyzeEarlyExit(context: EarlyExitContext): Promise<EarlyExitAnalysisResult> {
    const systemPrompt = `You are analyzing whether a discretionary early exit from a trade was correct.
Respond ONLY with valid JSON. Be direct and educational.

Schema:
{
  "exit_quality": "excellent" | "good" | "neutral" | "poor" | "mistake",
  "lesson": string (1-2 sentences),
  "pattern_match": string | null,
  "full_analysis": string
}`;

    const userPrompt = `Analyze this early exit:\n\n${JSON.stringify(context, null, 2)}`;

    const startMs = Date.now();
    try {
      const response = await this.client.messages.create({
        model: 'claude-opus-4-5',
        max_tokens: this.maxTokens,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      });

      const durationMs = Date.now() - startMs;
      const firstBlock = response.content[0];
      const rawText = firstBlock?.type === 'text' ? firstBlock.text : '';
      const inputTokens = response.usage?.input_tokens ?? 0;
      const outputTokens = response.usage?.output_tokens ?? 0;

      logger.info(
        { provider: 'claude', method: 'analyzeEarlyExit', durationMs, inputTokens, outputTokens },
        'Claude AI call completed'
      );

      return this.parseExitResult(rawText);
    } catch (err) {
      return this.handleError(err, 'analyzeEarlyExit', DEFAULT_EXIT_RESULT);
    }
  }

  // ─── generateInsights ───────────────────────────────────────────────────────

  async generateInsights(context: InsightsContext): Promise<AIInsight[]> {
    const systemPrompt = `You are a trading performance analyst. Generate actionable insights from trading data.
Each insight must be specific, data-backed, and actionable.
Respond with JSON array of AIInsight objects only.

Schema for each insight:
{
  "category": "session" | "pair" | "r_factor" | "exit_pattern" | "skip_pattern" | "timing" | "general",
  "severity": "positive" | "neutral" | "warning" | "critical",
  "title": string,
  "detail": string,
  "data_points": number,
  "action_recommended": string | null
}`;

    const userPrompt = `Generate insights for this strategy performance data:\n\n${JSON.stringify(context, null, 2)}`;

    const startMs = Date.now();
    try {
      const response = await this.client.messages.create({
        model: 'claude-opus-4-5',
        max_tokens: Math.max(this.maxTokens, 2000), // insights need more tokens
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      });

      const durationMs = Date.now() - startMs;
      const firstBlock = response.content[0];
      const rawText = firstBlock?.type === 'text' ? firstBlock.text : '';
      const inputTokens = response.usage?.input_tokens ?? 0;
      const outputTokens = response.usage?.output_tokens ?? 0;

      logger.info(
        { provider: 'claude', method: 'generateInsights', durationMs, inputTokens, outputTokens },
        'Claude AI call completed'
      );

      return this.parseInsightsResult(rawText);
    } catch (err) {
      return this.handleError(err, 'generateInsights', []);
    }
  }

  // ─── isAvailable ────────────────────────────────────────────────────────────

  async isAvailable(): Promise<boolean> {
    try {
      await this.client.messages.create({
        model: 'claude-opus-4-5',
        max_tokens: 5,
        messages: [{ role: 'user', content: 'ping' }],
      });
      return true;
    } catch (err) {
      logger.warn({ err }, 'Claude provider availability check failed');
      return false;
    }
  }

  // ─── Parsing helpers ─────────────────────────────────────────────────────────

  private parseSignalResult(raw: string): SignalAnalysisResult {
    try {
      const json = extractJson(raw);
      const parsed = SignalAnalysisResultSchema.parse(json);
      return parsed;
    } catch (err) {
      logger.error({ err, raw }, 'Failed to parse Claude signal analysis response');
      return DEFAULT_SIGNAL_RESULT;
    }
  }

  private parseExitResult(raw: string): EarlyExitAnalysisResult {
    try {
      const json = extractJson(raw);
      const parsed = EarlyExitAnalysisResultSchema.parse(json);
      return parsed;
    } catch (err) {
      logger.error({ err, raw }, 'Failed to parse Claude exit analysis response');
      return DEFAULT_EXIT_RESULT;
    }
  }

  private parseInsightsResult(raw: string): AIInsight[] {
    try {
      const json = extractJson(raw);
      const parsed = AIInsightsArraySchema.parse(json);
      return parsed;
    } catch (err) {
      logger.error({ err, raw }, 'Failed to parse Claude insights response');
      return [];
    }
  }

  // ─── Error handling ──────────────────────────────────────────────────────────

  private handleError<T>(err: unknown, method: string, fallback: T): T {
    const error = err as Record<string, unknown>;

    // Anthropic rate limit
    if (error?.status === 429 || (error as { error?: { type?: string } })?.error?.type === 'rate_limit_error') {
      logger.error({ method, err }, 'Claude rate limit hit');
      throw new AppError(
        ErrorCode.QUANT_ENGINE_UNAVAILABLE,
        'AI rate limit reached. Please try again later.',
        429,
        { code: 'RATE_LIMITED', provider: 'claude', method }
      );
    }

    // Timeout
    if (
      error?.name === 'APIConnectionTimeoutError' ||
      (typeof error?.message === 'string' && error.message.includes('timeout'))
    ) {
      logger.error({ method, err }, 'Claude request timed out');
      throw new AppError(
        ErrorCode.QUANT_ENGINE_UNAVAILABLE,
        'AI request timed out.',
        504,
        { code: 'AI_TIMEOUT', provider: 'claude', method }
      );
    }

    // Generic API error — log and return safe default
    logger.error({ method, err }, 'Claude API error — returning safe default');
    return fallback;
  }
}

// ─── Utility: extract JSON from a string (handles markdown code fences) ───────

function extractJson(raw: string): unknown {
  // Strip markdown code fences if present
  const stripped = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();

  return JSON.parse(stripped);
}
