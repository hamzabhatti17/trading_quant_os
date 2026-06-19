import OpenAI from 'openai';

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

export class OpenAIProvider implements IAIProvider {
  private client: OpenAI;
  private maxTokens: number;

  constructor(apiKey: string, options: { maxTokens: number; timeoutMs: number }) {
    this.client = new OpenAI({
      apiKey,
      timeout: options.timeoutMs,
    });
    this.maxTokens = options.maxTokens;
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

    const startMs = Date.now();
    try {
      const response = await this.client.chat.completions.create({
        model: 'gpt-4o',
        max_tokens: this.maxTokens,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Analyze this trading signal:\n\n${JSON.stringify(context, null, 2)}` },
        ],
      });

      const durationMs = Date.now() - startMs;
      const rawText = response.choices[0]?.message?.content ?? '';
      const inputTokens = response.usage?.prompt_tokens ?? 0;
      const outputTokens = response.usage?.completion_tokens ?? 0;

      logger.info(
        { provider: 'openai', method: 'analyzeSignal', durationMs, inputTokens, outputTokens },
        'OpenAI call completed'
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

    const startMs = Date.now();
    try {
      const response = await this.client.chat.completions.create({
        model: 'gpt-4o',
        max_tokens: this.maxTokens,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Analyze this early exit:\n\n${JSON.stringify(context, null, 2)}` },
        ],
      });

      const durationMs = Date.now() - startMs;
      const rawText = response.choices[0]?.message?.content ?? '';
      const inputTokens = response.usage?.prompt_tokens ?? 0;
      const outputTokens = response.usage?.completion_tokens ?? 0;

      logger.info(
        { provider: 'openai', method: 'analyzeEarlyExit', durationMs, inputTokens, outputTokens },
        'OpenAI call completed'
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
Respond with a JSON object containing an "insights" array of AIInsight objects.

Schema for each insight:
{
  "category": "session" | "pair" | "r_factor" | "exit_pattern" | "skip_pattern" | "timing" | "general",
  "severity": "positive" | "neutral" | "warning" | "critical",
  "title": string,
  "detail": string,
  "data_points": number,
  "action_recommended": string | null
}`;

    const startMs = Date.now();
    try {
      const response = await this.client.chat.completions.create({
        model: 'gpt-4o-mini', // cheaper model for bulk insights
        max_tokens: Math.max(this.maxTokens, 2000),
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: `Generate insights for this strategy performance data:\n\n${JSON.stringify(context, null, 2)}`,
          },
        ],
      });

      const durationMs = Date.now() - startMs;
      const rawText = response.choices[0]?.message?.content ?? '';
      const inputTokens = response.usage?.prompt_tokens ?? 0;
      const outputTokens = response.usage?.completion_tokens ?? 0;

      logger.info(
        { provider: 'openai', method: 'generateInsights', durationMs, inputTokens, outputTokens },
        'OpenAI call completed'
      );

      return this.parseInsightsResult(rawText);
    } catch (err) {
      return this.handleError(err, 'generateInsights', []);
    }
  }

  // ─── isAvailable ────────────────────────────────────────────────────────────

  async isAvailable(): Promise<boolean> {
    try {
      await this.client.chat.completions.create({
        model: 'gpt-4o-mini',
        max_tokens: 5,
        messages: [{ role: 'user', content: 'ping' }],
      });
      return true;
    } catch (err) {
      logger.warn({ err }, 'OpenAI provider availability check failed');
      return false;
    }
  }

  // ─── Parsing helpers ─────────────────────────────────────────────────────────

  private parseSignalResult(raw: string): SignalAnalysisResult {
    try {
      const json = JSON.parse(raw);
      return SignalAnalysisResultSchema.parse(json);
    } catch (err) {
      logger.error({ err, raw }, 'Failed to parse OpenAI signal analysis response');
      return DEFAULT_SIGNAL_RESULT;
    }
  }

  private parseExitResult(raw: string): EarlyExitAnalysisResult {
    try {
      const json = JSON.parse(raw);
      return EarlyExitAnalysisResultSchema.parse(json);
    } catch (err) {
      logger.error({ err, raw }, 'Failed to parse OpenAI exit analysis response');
      return DEFAULT_EXIT_RESULT;
    }
  }

  private parseInsightsResult(raw: string): AIInsight[] {
    try {
      const json = JSON.parse(raw);
      // OpenAI json_object mode wraps arrays — handle both { insights: [...] } and [...]
      const arr = Array.isArray(json) ? json : (json.insights ?? json.data ?? []);
      return AIInsightsArraySchema.parse(arr);
    } catch (err) {
      logger.error({ err, raw }, 'Failed to parse OpenAI insights response');
      return [];
    }
  }

  // ─── Error handling ──────────────────────────────────────────────────────────

  private handleError<T>(err: unknown, method: string, fallback: T): T {
    const error = err as Record<string, unknown>;

    // OpenAI rate limit
    if (error?.status === 429) {
      logger.error({ method, err }, 'OpenAI rate limit hit');
      throw new AppError(
        ErrorCode.QUANT_ENGINE_UNAVAILABLE,
        'AI rate limit reached. Please try again later.',
        429,
        { code: 'RATE_LIMITED', provider: 'openai', method }
      );
    }

    // Timeout
    if (
      error?.name === 'APIConnectionTimeoutError' ||
      (typeof error?.message === 'string' && error.message.includes('timeout'))
    ) {
      logger.error({ method, err }, 'OpenAI request timed out');
      throw new AppError(
        ErrorCode.QUANT_ENGINE_UNAVAILABLE,
        'AI request timed out.',
        504,
        { code: 'AI_TIMEOUT', provider: 'openai', method }
      );
    }

    // Generic API error — log and return safe default
    logger.error({ method, err }, 'OpenAI API error — returning safe default');
    return fallback;
  }
}
